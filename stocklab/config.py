"""설정. stocklab/.env 를 읽는다 (키는 이 파일에만, GitHub에 올리지 않는다)."""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
KST = timezone(timedelta(hours=9))


def _load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key.strip(), value)


_load_env(ROOT / ".env")


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


DATA_DIR = Path(env("RESEARCH_DATA_DIR") or (ROOT / "data"))
DB_PATH = Path(env("RESEARCH_DB") or (DATA_DIR / "research.db"))
THEMES_PATH = Path(env("RESEARCH_THEMES") or (ROOT / "themes.json"))

# 한국투자증권 Open API
KIS_ENV = env("KIS_ENV", "real")  # real | mock
KIS_APP_KEY = env("KIS_APP_KEY")
KIS_APP_SECRET = env("KIS_APP_SECRET")
KIS_BASE = {
    "real": "https://openapi.koreainvestment.com:9443",
    "mock": "https://openapivts.koreainvestment.com:29443",
}
# 호출 간격(초). 모의투자 서버는 초당 1회 정도로 느리게.
KIS_INTERVAL = float(env("KIS_INTERVAL") or ("1.0" if KIS_ENV == "mock" else "0.12"))

# DART OpenAPI
DART_API_KEY = env("DART_API_KEY")

# 네이버 뉴스 검색 API: developers(developers.naver.com) 또는 hub(NAVER API HUB, 네이버 클라우드)
NAVER_API = env("NAVER_API", "developers")
NAVER_CLIENT_ID = env("NAVER_CLIENT_ID")
NAVER_CLIENT_SECRET = env("NAVER_CLIENT_SECRET")


def now_kst() -> datetime:
    return datetime.now(KST)


def today_str() -> str:
    return now_kst().strftime("%Y%m%d")
