"""DART OpenAPI — 회사 고유번호(종목명→종목코드), 공시 목록.

공시 목록은 날짜만 준다(시각 없음). 시각은 같은 내용을 다룬 뉴스 시각으로 보완한다.
"""
from __future__ import annotations

import io
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta

from .. import config
from .http import Throttle, get_json, request

BASE = "https://opendart.fss.or.kr/api"


class DartError(Exception):
    pass


def _key() -> str:
    if not config.DART_API_KEY:
        raise DartError("stocklab/.env 에 DART_API_KEY 를 넣어 주세요. (opendart.fss.or.kr 에서 무료 발급)")
    return config.DART_API_KEY


def corp_codes() -> list:
    """상장사 목록 [{corp_code, corp_name, stock_code}]."""
    raw = request("GET", f"{BASE}/corpCode.xml", params={"crtfc_key": _key()}, timeout=60)
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise DartError(f"DART 회사 목록을 받지 못했어요: {raw[:200]!r}") from None
    xml_name = [n for n in zf.namelist() if n.lower().endswith(".xml")][0]
    root = ET.fromstring(zf.read(xml_name))
    out = []
    for item in root.iter("list"):
        stock = (item.findtext("stock_code") or "").strip()
        if not stock:
            continue
        out.append({
            "corp_code": (item.findtext("corp_code") or "").strip(),
            "corp_name": (item.findtext("corp_name") or "").strip(),
            "stock_code": stock,
        })
    return out


_throttle = Throttle(0.2)


def disclosures(corp_code: str, start: str, end: str) -> list:
    """start~end(YYYYMMDD) 공시 목록. 회사 고유번호가 있으면 긴 기간도 조회된다."""
    out = []
    page = 1
    while True:
        _throttle.wait()
        data = get_json(f"{BASE}/list.json", params={
            "crtfc_key": _key(),
            "corp_code": corp_code,
            "bgn_de": start,
            "end_de": end,
            "page_no": page,
            "page_count": 100,
        })
        status = data.get("status")
        if status == "013":  # 조회된 데이터 없음
            break
        if status != "000":
            raise DartError(f"공시 조회 실패: {status} {data.get('message')}")
        out.extend(data.get("list") or [])
        if page >= int(data.get("total_page") or 1):
            break
        page += 1
    return out


def market_list(pblntf_ty: str, start: str, end: str, get=None) -> list:
    """시장 전체 공시 목록 (회사 고유번호 없이, 2027-01-02). 공시 종류(pblntf_ty: B=주요사항보고, I=거래소공시 …) 하나,
    start~end(YYYYMMDD). 회사 고유번호 없이는 검색 기간이 3개월까지라 부르는 쪽이 한 달씩 나눈다. 정정 공시도 그대로 온다."""
    get = get or get_json
    out = []
    page = 1
    while True:
        _throttle.wait()
        data = get(f"{BASE}/list.json", params={
            "crtfc_key": _key(),
            "bgn_de": start,
            "end_de": end,
            "pblntf_ty": pblntf_ty,
            "page_no": page,
            "page_count": 100,
        })
        status = data.get("status")
        if status == "013":  # 조회된 데이터 없음
            break
        if status != "000":
            raise DartError(f"공시 조회 실패: {status} {data.get('message')}")
        out.extend(data.get("list") or [])
        if page >= int(data.get("total_page") or 1):
            break
        page += 1
    return out


def month_chunks(start: str, end: str) -> list:
    """start~end 를 달력 한 달씩 [(YYYYMMDD, YYYYMMDD)] — 날마다 시작일이 바뀌어도 칸이 같아 받은 달을 다시 안 받는다."""
    s = datetime.strptime(start[:6] + "01", "%Y%m%d")
    e = datetime.strptime(end, "%Y%m%d")
    out = []
    while s <= e:
        nxt = (s.replace(day=28) + timedelta(days=4)).replace(day=1)
        out.append((s.strftime("%Y%m%d"), min(nxt - timedelta(days=1), e).strftime("%Y%m%d")))
        s = nxt
    return out


def year_chunks(start: str, end: str, years: int = 1) -> list:
    """긴 기간을 나눠서 조회 (한 번에 너무 길면 실패할 수 있어서)."""
    s = datetime.strptime(start, "%Y%m%d")
    e = datetime.strptime(end, "%Y%m%d")
    chunks = []
    while s <= e:
        nxt = min(e, s + timedelta(days=365 * years - 1))
        chunks.append((s.strftime("%Y%m%d"), nxt.strftime("%Y%m%d")))
        s = nxt + timedelta(days=1)
    return chunks

