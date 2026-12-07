"""빅카인즈(bigkinds.or.kr)에서 내려받은 뉴스 엑셀(.xlsx) 가져오기.

빅카인즈 → 뉴스분석 → 뉴스검색·분석 → 기간·검색어 입력 → [엑셀 다운로드].
열 이름(일자, 언론사, 제목, 본문, URL 등)으로 찾기 때문에 열 순서가 바뀌어도 된다.
외부 라이브러리 없이 xlsx(zip + xml)를 직접 읽는다.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
import zipfile

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def _col_index(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_xlsx(path) -> list:
    """첫 번째 시트를 [ [셀,...], ... ] 로."""
    with zipfile.ZipFile(path) as zf:
        shared = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", NS):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
        sheet = "xl/worksheets/sheet1.xml"
        if sheet not in zf.namelist():
            sheet = sorted(n for n in zf.namelist() if n.startswith("xl/worksheets/sheet"))[0]
        root = ET.fromstring(zf.read(sheet))
        rows = []
        for row in root.iter(f"{{{NS['m']}}}row"):
            cells = {}
            for c in row.findall("m:c", NS):
                idx = _col_index(c.get("r", "A1"))
                kind = c.get("t")
                if kind == "inlineStr":
                    value = "".join(t.text or "" for t in c.iter(f"{{{NS['m']}}}t"))
                else:
                    v = c.find("m:v", NS)
                    value = v.text if v is not None else ""
                    if kind == "s" and value != "":
                        value = shared[int(value)]
                cells[idx] = value or ""
            if cells:
                rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
        return rows


def _find(header: list, *names) -> int:
    for name in names:
        for i, h in enumerate(header):
            if h.replace(" ", "") == name:
                return i
    for name in names:
        for i, h in enumerate(header):
            if name in h.replace(" ", ""):
                return i
    return -1


def _date(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if len(digits) >= 12:
        return digits[:12]
    if len(digits) >= 8:
        return digits[:8]
    # 엑셀 날짜 숫자(1900 기준 일수)로 온 경우
    try:
        from datetime import datetime, timedelta
        return (datetime(1899, 12, 30) + timedelta(days=float(value))).strftime("%Y%m%d")
    except (TypeError, ValueError):
        return ""


def parse_rows(rows: list) -> list:
    if not rows:
        return []
    header = [h.strip() for h in rows[0]]
    i_date = _find(header, "일자", "날짜")
    i_press = _find(header, "언론사")
    i_title = _find(header, "제목")
    i_body = _find(header, "본문")
    i_url = _find(header, "URL", "원본주소")
    i_id = _find(header, "뉴스식별자")
    if i_date < 0 or i_title < 0:
        raise ValueError(f"빅카인즈 파일 형식이 아니에요. 열: {header}")
    out = []
    for r in rows[1:]:
        get = lambda i: (r[i] if 0 <= i < len(r) else "").strip()  # noqa: E731
        title = get(i_title)
        published = _date(get(i_date))
        if not title or not published:
            continue
        url = get(i_url) or f"bigkinds:{get(i_id) or published + ':' + title}"
        out.append({
            "url": url,
            "source": "bigkinds",
            "press": get(i_press),
            "title": title,
            "summary": get(i_body)[:500],
            "body": get(i_body),  # 종목·테마 연결에만 쓰고 저장은 앞부분만
            "published": published,
            "has_time": len(published) == 12,
        })
    return out


def load(path) -> list:
    return parse_rows(read_xlsx(path))
