"""SQLite 저장소. 파일 하나(stocklab/data/research.db). 서버 설치 필요 없음."""
from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS stocks (
  code TEXT PRIMARY KEY,          -- 종목코드 6자리
  name TEXT NOT NULL,
  corp_code TEXT                  -- DART 고유번호 8자리
);
CREATE TABLE IF NOT EXISTS themes (
  theme TEXT NOT NULL,
  code TEXT NOT NULL,
  PRIMARY KEY (theme, code)
);
CREATE TABLE IF NOT EXISTS theme_keywords (
  theme TEXT NOT NULL,
  keyword TEXT NOT NULL,
  PRIMARY KEY (theme, keyword)
);
CREATE TABLE IF NOT EXISTS daily (
  code TEXT NOT NULL,
  date TEXT NOT NULL,             -- YYYYMMDD
  open REAL, high REAL, low REAL, close REAL,
  volume REAL,
  value REAL,                     -- 거래대금(원)
  PRIMARY KEY (code, date)
);
CREATE TABLE IF NOT EXISTS minute (
  code TEXT NOT NULL,
  ts TEXT NOT NULL,               -- YYYYMMDDHHMM (한국 시간, 그 분의 봉)
  open REAL, high REAL, low REAL, close REAL,
  volume REAL,
  PRIMARY KEY (code, ts)
);
CREATE TABLE IF NOT EXISTS minute_done (
  code TEXT NOT NULL,
  date TEXT NOT NULL,             -- 이 날짜 분봉을 다 받았음
  rows INTEGER,
  PRIMARY KEY (code, date)
);
CREATE TABLE IF NOT EXISTS disclosures (
  rcept_no TEXT PRIMARY KEY,
  corp_code TEXT, code TEXT,
  report_nm TEXT, flr_nm TEXT, rm TEXT,
  rcept_dt TEXT,                  -- YYYYMMDD (DART는 시각을 주지 않음)
  label TEXT
);
CREATE TABLE IF NOT EXISTS news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  source TEXT NOT NULL,           -- naver | bigkinds
  press TEXT,                     -- 언론사
  title TEXT NOT NULL,
  summary TEXT,
  published TEXT NOT NULL,        -- 'YYYYMMDDHHMM' (시각 있음) 또는 'YYYYMMDD' (날짜만)
  has_time INTEGER NOT NULL,
  label TEXT
);
CREATE TABLE IF NOT EXISTS news_links (
  news_id INTEGER NOT NULL,
  target TEXT NOT NULL,           -- 'code:005930' 또는 'theme:로봇'
  PRIMARY KEY (news_id, target)
);
CREATE INDEX IF NOT EXISTS news_published ON news (published);
CREATE INDEX IF NOT EXISTS links_target ON news_links (target);
CREATE TABLE IF NOT EXISTS events (
  theme TEXT NOT NULL,
  date TEXT NOT NULL,             -- 이벤트 날 D
  code TEXT NOT NULL,             -- 그날 대장주(테마 안 거래대금 1위)
  prev_date TEXT, prev_close REAL,
  high_pct REAL, close_pct REAL,  -- 전일 종가 대비 고가 / 종가 %
  value REAL,
  first_cross TEXT,               -- 분봉에서 처음 +기준% 넘은 분 (YYYYMMDDHHMM), 분봉 없으면 NULL
  PRIMARY KEY (theme, date)
);
-- 하루봉 과거 시험용 전 종목 (토스증권 일봉, 테마 종목 표와 따로 — KIS 수집·이벤트는 이 표를 안 본다)
CREATE TABLE IF NOT EXISTS market_stocks (
  code TEXT PRIMARY KEY,
  name TEXT, market TEXT,
  full_since TEXT                 -- 이 날짜부터 끝까지 다 받았음 (상장이 늦은 종목도 다시 처음부터 받지 않게)
);
CREATE TABLE IF NOT EXISTS market_daily (
  code TEXT NOT NULL,
  date TEXT NOT NULL,             -- YYYYMMDD
  open REAL, high REAL, low REAL, close REAL,
  volume REAL,
  value REAL,                     -- 거래대금(원). 토스가 안 주면 종가×거래량 근사
  PRIMARY KEY (code, date)
);
-- 시장 전체 DART 공시 (하루봉 과거 시험의 '공시 다음 날' 조건용, 2027-01-02). 정정 공시는 빼고 저장.
CREATE TABLE IF NOT EXISTS market_events (
  rcept_no TEXT PRIMARY KEY,
  code TEXT NOT NULL,             -- 종목코드 6자리 (상장사만)
  corp_name TEXT, corp_cls TEXT,  -- Y 코스피 · K 코스닥
  report_nm TEXT,
  rcept_dt TEXT,                  -- YYYYMMDD (시각 없음 → 그날 종가 신호, 다음 날 시가에 삼)
  ty TEXT                         -- 공시 종류 (B 주요사항보고 …)
);
CREATE INDEX IF NOT EXISTS market_events_code ON market_events (code, rcept_dt);
CREATE TABLE IF NOT EXISTS market_event_months (
  ty TEXT NOT NULL, bgn TEXT NOT NULL, end TEXT NOT NULL,
  rows INTEGER, at TEXT,          -- 받은 날 (YYYYMMDD)
  PRIMARY KEY (ty, bgn, end)
);
CREATE TABLE IF NOT EXISTS runs (
  task TEXT PRIMARY KEY,
  at TEXT, note TEXT
);
"""


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    return conn


def upsert_daily(conn: sqlite3.Connection, code: str, rows: list) -> int:
    conn.executemany(
        "INSERT OR REPLACE INTO daily (code,date,open,high,low,close,volume,value) VALUES (?,?,?,?,?,?,?,?)",
        [(code, r["date"], r["open"], r["high"], r["low"], r["close"], r["volume"], r["value"]) for r in rows],
    )
    return len(rows)


def upsert_minutes(conn: sqlite3.Connection, code: str, rows: list) -> int:
    conn.executemany(
        "INSERT OR REPLACE INTO minute (code,ts,open,high,low,close,volume) VALUES (?,?,?,?,?,?,?)",
        [(code, r["ts"], r["open"], r["high"], r["low"], r["close"], r["volume"]) for r in rows],
    )
    return len(rows)


def insert_news(conn: sqlite3.Connection, item: dict, targets: list) -> bool:
    """같은 URL은 한 번만 저장. 연결(target)은 계속 추가. 새 기사면 True."""
    cur = conn.execute(
        "INSERT OR IGNORE INTO news (url,source,press,title,summary,published,has_time) VALUES (?,?,?,?,?,?,?)",
        (item["url"], item["source"], item.get("press"), item["title"], item.get("summary"),
         item["published"], 1 if item["has_time"] else 0),
    )
    created = cur.rowcount > 0
    news_id = conn.execute("SELECT id FROM news WHERE url=?", (item["url"],)).fetchone()["id"]
    conn.executemany(
        "INSERT OR IGNORE INTO news_links (news_id,target) VALUES (?,?)",
        [(news_id, t) for t in targets],
    )
    return created


def mark_run(conn: sqlite3.Connection, task: str, at: str, note: str = "") -> None:
    conn.execute("INSERT OR REPLACE INTO runs (task,at,note) VALUES (?,?,?)", (task, at, note))
