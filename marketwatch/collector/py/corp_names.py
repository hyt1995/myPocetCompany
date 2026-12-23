"""상장 종목 이름표 (DART 고유번호 파일 corpCode.xml → 종목코드가 있는 회사만).

뉴스 속보 제목에서 종목을 찾을 때 쓴다. 파이썬 3.8 표준 라이브러리만.
출력(마지막 줄): {"ok": true, "names": [["005930", "삼성전자"], ...]} 또는 {"ok": false, "error": "..."}
키: DART_API_KEY (수집기 .env, 값은 출력하지 않는다).
"""
import io
import json
import os
import sys
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

URL = "https://opendart.fss.or.kr/api/corpCode.xml?crtfc_key="


def parse(xml_bytes):
    root = ET.fromstring(xml_bytes)
    out = []
    for el in root.iter("list"):
        code = (el.findtext("stock_code") or "").strip()
        name = (el.findtext("corp_name") or "").strip()
        if len(code) == 6 and name:
            out.append([code, name])
    return out


def from_zip(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        name = next((n for n in z.namelist() if n.lower().endswith(".xml")), None)
        if not name:
            raise ValueError("zip 안에 xml 이 없어요")
        return parse(z.read(name))


def main():
    key = (os.environ.get("DART_API_KEY") or "").strip()
    if not key:
        print(json.dumps({"ok": False, "error": "DART_API_KEY 없음"}, ensure_ascii=False))
        return
    try:
        req = urllib.request.Request(URL + key, headers={"User-Agent": "mypocetcompany-collector"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        if not data.startswith(b"PK"):
            # 오류면 DART 가 XML/JSON 메시지를 돌려준다 (키는 안 들어 있음)
            raise ValueError("DART 응답이 zip 이 아님: " + data[:200].decode("utf-8", "replace"))
        names = from_zip(data)
        print(json.dumps({"ok": True, "names": names}, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001
        msg = str(e).replace(key, "***")
        print(json.dumps({"ok": False, "error": msg[:300]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
    sys.exit(0)
