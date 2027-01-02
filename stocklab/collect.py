"""수집: 테마 종목 정리 → 일봉 → 공시 → 분봉 → 뉴스. 모두 이어받기(중간에 끊겨도 다시 실행하면 이어서)."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta

from . import config, events as ev
from .classify import classify_disclosure, classify_news
from .db import insert_news, mark_run, upsert_daily, upsert_minutes


def log(msg: str) -> None:
    print(f"[{config.now_kst().strftime('%m-%d %H:%M:%S')}] {msg}", flush=True)


def days_ago(n: int) -> str:
    return (config.now_kst() - timedelta(days=n)).strftime("%Y%m%d")


# ---------------------------------------------------------------- 테마 종목

def load_themes_file() -> dict:
    if not config.THEMES_PATH.exists():
        raise SystemExit(f"{config.THEMES_PATH} 가 없어요. themes.example.json 을 복사해서 만드세요.")
    data = json.loads(config.THEMES_PATH.read_text(encoding="utf-8"))
    return {k: v for k, v in data.items() if not k.startswith("_")}


def resolve_names(wanted: list, listed: list) -> tuple:
    """종목명(또는 6자리 코드) → 상장사. (찾은 것, 못 찾은 것과 비슷한 이름)"""
    by_name = {c["corp_name"]: c for c in listed}
    by_code = {c["stock_code"]: c for c in listed}
    found, missing = [], []
    for w in wanted:
        w = w.strip()
        hit = by_code.get(w) or by_name.get(w)
        if not hit:
            low = w.replace(" ", "").lower()
            same = [c for c in listed if c["corp_name"].replace(" ", "").lower() == low]
            hit = same[0] if len(same) == 1 else None
        if hit:
            found.append(hit)
        else:
            similar = [c["corp_name"] for c in listed if w[:2] and w[:2] in c["corp_name"]][:8]
            missing.append((w, similar))
    return found, missing


def resolve_themes(conn: sqlite3.Connection) -> None:
    from .sources import dart
    themes = load_themes_file()
    log("DART 상장사 목록 받는 중…")
    listed = dart.corp_codes()
    log(f"상장사 {len(listed)}곳")
    conn.execute("DELETE FROM themes")
    conn.execute("DELETE FROM theme_keywords")
    problems = 0
    for theme, spec in themes.items():
        found, missing = resolve_names(spec.get("stocks", []), listed)
        for c in found:
            conn.execute("INSERT OR REPLACE INTO stocks (code,name,corp_code) VALUES (?,?,?)",
                         (c["stock_code"], c["corp_name"], c["corp_code"]))
            conn.execute("INSERT OR IGNORE INTO themes (theme,code) VALUES (?,?)", (theme, c["stock_code"]))
        for kw in spec.get("keywords", []):
            conn.execute("INSERT OR IGNORE INTO theme_keywords (theme,keyword) VALUES (?,?)", (theme, kw))
        log(f"[{theme}] 종목 {len(found)}개: {', '.join(c['corp_name'] for c in found)}")
        for name, similar in missing:
            problems += 1
            log(f"  ⚠ '{name}' 를 못 찾았어요. 비슷한 이름: {', '.join(similar) or '없음'}")
    conn.commit()
    if problems:
        log("themes.json 의 이름을 DART 회사명과 똑같이 고치거나 6자리 종목코드로 적고 다시 실행하세요.")


def theme_members(conn: sqlite3.Connection) -> dict:
    out = {}
    for r in conn.execute("SELECT theme, code FROM themes ORDER BY theme"):
        out.setdefault(r["theme"], []).append(r["code"])
    return out


def all_stocks(conn: sqlite3.Connection) -> list:
    return [dict(r) for r in conn.execute(
        "SELECT s.code, s.name, s.corp_code FROM stocks s WHERE s.code IN (SELECT code FROM themes) ORDER BY s.name")]


def theme_keywords(conn: sqlite3.Connection) -> dict:
    out = {}
    for r in conn.execute("SELECT theme, keyword FROM theme_keywords"):
        out.setdefault(r["theme"], []).append(r["keyword"])
    return out


# ---------------------------------------------------------------- 일봉

def collect_daily(conn: sqlite3.Connection, kis, years: float) -> None:
    start_all = days_ago(int(365 * years))
    today = config.today_str()
    for s in all_stocks(conn):
        row = conn.execute("SELECT MIN(date) lo, MAX(date) hi FROM daily WHERE code=?", (s["code"],)).fetchone()
        ranges = []
        if row["lo"] is None:
            ranges.append((start_all, today))
        else:
            if row["lo"] > start_all:
                older_end = (datetime.strptime(row["lo"], "%Y%m%d") - timedelta(days=1)).strftime("%Y%m%d")
                ranges.append((start_all, older_end))
            recent_start = (datetime.strptime(row["hi"], "%Y%m%d") - timedelta(days=7)).strftime("%Y%m%d")
            ranges.append((recent_start, today))
        total = 0
        for a, b in ranges:
            if a > b:
                continue
            rows = kis.daily(s["code"], a, b)
            total += upsert_daily(conn, s["code"], rows)
            conn.commit()
        log(f"일봉 {s['name']}({s['code']}): {total}개 저장")
    mark_run(conn, "daily", config.now_kst().isoformat())
    conn.commit()


# ---------------------------------------------------------------- 공시

def collect_disclosures(conn: sqlite3.Connection, years: float) -> None:
    from .sources import dart
    start_all = days_ago(int(365 * years))
    today = config.today_str()
    for s in all_stocks(conn):
        if not s["corp_code"]:
            continue
        hi = conn.execute("SELECT MAX(rcept_dt) hi FROM disclosures WHERE code=?", (s["code"],)).fetchone()["hi"]
        start = start_all if hi is None else (datetime.strptime(hi, "%Y%m%d") - timedelta(days=7)).strftime("%Y%m%d")
        n = 0
        for a, b in dart.year_chunks(start, today):
            for d in dart.disclosures(s["corp_code"], a, b):
                conn.execute(
                    "INSERT OR REPLACE INTO disclosures (rcept_no,corp_code,code,report_nm,flr_nm,rm,rcept_dt,label) "
                    "VALUES (?,?,?,?,?,?,?,?)",
                    (d["rcept_no"], s["corp_code"], s["code"], d.get("report_nm", "").strip(), d.get("flr_nm"),
                     d.get("rm"), d.get("rcept_dt"), classify_disclosure(d.get("report_nm", ""))),
                )
                n += 1
        conn.commit()
        log(f"공시 {s['name']}: {n}건")
    mark_run(conn, "disclosures", config.now_kst().isoformat())
    conn.commit()


# ---------------------------------------------------------------- 분봉

def collect_minutes(conn: sqlite3.Connection, kis, targets: list) -> None:
    """targets = [(code, date)]. 이미 받은 날은 건너뛴다. 보관 기간(약 1년)이 지난 날은 비어 있다."""
    done = {(r["code"], r["date"]) for r in conn.execute("SELECT code, date FROM minute_done")}
    todo = [t for t in targets if t not in done]
    log(f"분봉 받을 날 {len(todo)}개 (이미 받은 날 {len(targets) - len(todo)}개 건너뜀)")
    for i, (code, date) in enumerate(todo, 1):
        rows = kis.minutes(code, date)
        upsert_minutes(conn, code, rows)
        if rows or date < days_ago(1):
            conn.execute("INSERT OR REPLACE INTO minute_done (code,date,rows) VALUES (?,?,?)", (code, date, len(rows)))
        conn.commit()
        if i % 20 == 0 or i == len(todo):
            log(f"분봉 {i}/{len(todo)}")


def event_minute_targets(conn: sqlite3.Connection, days: int, all_members: bool) -> list:
    since = days_ago(days)
    members = theme_members(conn)
    out = []
    for e in conn.execute("SELECT theme, date, code FROM events WHERE date >= ? ORDER BY date", (since,)):
        codes = members.get(e["theme"], []) if all_members else [e["code"]]
        out.extend((c, e["date"]) for c in codes)
    return sorted(set(out))


def recent_minute_targets(conn: sqlite3.Connection, n_days: int) -> list:
    dates = [r["date"] for r in conn.execute("SELECT DISTINCT date FROM daily ORDER BY date DESC LIMIT ?", (n_days,))]
    return [(s["code"], d) for s in all_stocks(conn) for d in dates]


# ---------------------------------------------------------------- 뉴스

def link_targets(text: str, stocks: list, keywords: dict) -> list:
    """기사 제목·본문에 나온 종목명·테마 키워드 → ['code:..', 'theme:..']."""
    out = []
    for s in stocks:
        if s["name"] and s["name"] in text:
            out.append(f"code:{s['code']}")
    for theme, words in keywords.items():
        if any(w and w in text for w in words):
            out.append(f"theme:{theme}")
    return out


def collect_naver(conn: sqlite3.Connection, per_query: int) -> None:
    from .sources import naver
    stocks = all_stocks(conn)
    kws = theme_keywords(conn)
    queries = [(s["name"], [f"code:{s['code']}"]) for s in stocks]
    for theme, words in kws.items():
        queries.extend((w, [f"theme:{theme}"]) for w in words)
    new = 0
    for q, base_targets in queries:
        items = naver.search(q, per_query)
        for it in items:
            targets = sorted(set(base_targets + link_targets(it["title"] + " " + it["summary"], stocks, kws)))
            if insert_news(conn, it, targets):
                new += 1
        conn.commit()
        log(f"뉴스 '{q}': {len(items)}건 확인")
    log(f"새 기사 {new}건")
    mark_run(conn, "naver", config.now_kst().isoformat())
    conn.commit()


def import_bigkinds(conn: sqlite3.Connection, paths: list) -> None:
    from .sources import bigkinds
    stocks = all_stocks(conn)
    kws = theme_keywords(conn)
    for path in paths:
        items = bigkinds.load(path)
        new = skipped = 0
        for it in items:
            text = it["title"] + " " + (it.get("body") or "")[:1500]
            targets = link_targets(text, stocks, kws)
            if not targets:
                skipped += 1
                continue
            if insert_news(conn, it, targets):
                new += 1
        conn.commit()
        log(f"빅카인즈 {path}: {len(items)}건 중 새로 저장 {new}건, 테마 종목과 무관해서 건너뜀 {skipped}건")


def label_unlabeled(conn: sqlite3.Connection) -> None:
    rows = conn.execute("SELECT id, title, summary FROM news WHERE label IS NULL").fetchall()
    conn.executemany("UPDATE news SET label=? WHERE id=?", [(classify_news(r["title"], r["summary"]), r["id"]) for r in rows])
    conn.commit()
    if rows:
        log(f"뉴스 {len(rows)}건 유형 분류")


def relabel_all(conn: sqlite3.Connection) -> None:
    conn.execute("UPDATE news SET label=NULL")
    for r in conn.execute("SELECT rcept_no, report_nm FROM disclosures").fetchall():
        conn.execute("UPDATE disclosures SET label=? WHERE rcept_no=?", (classify_disclosure(r["report_nm"]), r["rcept_no"]))
    label_unlabeled(conn)


# ---------------------------------------------------------------- 이벤트

def load_daily(conn: sqlite3.Connection, codes: list) -> dict:
    out = {}
    q = "SELECT * FROM daily WHERE code IN (%s)" % ",".join("?" * len(codes))
    for r in conn.execute(q, codes):
        out.setdefault(r["code"], {})[r["date"]] = dict(r)
    return out


def load_minutes(conn: sqlite3.Connection, code: str, date: str) -> list:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM minute WHERE code=? AND ts LIKE ? ORDER BY ts", (code, date + "%"))]


def build_events(conn: sqlite3.Connection, threshold: float, gap: int) -> None:
    conn.execute("DELETE FROM events")
    for theme, codes in theme_members(conn).items():
        daily = load_daily(conn, codes)
        found = ev.find_events(daily, threshold, gap)
        for e in found:
            cross = ev.first_cross(load_minutes(conn, e["code"], e["date"]), e["prev_close"], threshold)
            conn.execute(
                "INSERT OR REPLACE INTO events (theme,date,code,prev_date,prev_close,high_pct,close_pct,value,first_cross) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (theme, e["date"], e["code"], e["prev_date"], e["prev_close"], e["high_pct"], e["close_pct"], e["value"], cross),
            )
        log(f"[{theme}] 이벤트 {len(found)}개 (대장주 +{threshold}% 이상, 첫 급등만)")
    conn.commit()


# ---------------------------------------------------------------- 전 종목 일봉 (토스증권, 하루봉 과거 시험용)

def collect_market_daily(conn: sqlite3.Connection, client, years: float, markets=("KOSPI", "KOSDAQ"), limit: int = 0) -> dict:
    """코스피·코스닥 보통주 전부의 일봉을 market_daily 에 받는다. 끊겨도 다시 하면 이어서 (받은 종목은 최근 것만)."""
    start_all = days_ago(int(365 * years))
    stocks = []
    for m in markets:
        got = client.list_stocks(m)
        log(f"전 종목 목록 {m}: {len(got)}개")
        stocks.extend(got)
    for s in stocks:
        conn.execute("INSERT INTO market_stocks(code, name, market) VALUES(?,?,?) "
                     "ON CONFLICT(code) DO UPDATE SET name=excluded.name, market=excluded.market", (s["code"], s["name"], s["market"]))
    conn.commit()
    if limit:
        stocks = stocks[:limit]
    saved, failed = 0, 0
    for i, s in enumerate(stocks, 1):
        row = conn.execute("SELECT MAX(d.date) hi, s.full_since fs FROM market_stocks s LEFT JOIN market_daily d ON d.code = s.code "
                           "WHERE s.code=?", (s["code"],)).fetchone()
        full = row["hi"] is None or not row["fs"] or row["fs"] > start_all
        if full:
            since = start_all  # 처음이거나 더 긴 기간을 원하면 처음부터 (겹치는 날은 덮어씀)
        else:
            since = (datetime.strptime(row["hi"], "%Y%m%d") - timedelta(days=7)).strftime("%Y%m%d")
        try:
            rows = client.daily(s["code"], since)
        except Exception as e:  # 한 종목 실패는 건너뛰고 다음에 다시
            failed += 1
            log(f"일봉 실패 {s['name']}({s['code']}): {e}")
            if getattr(e, "status", None) in (401, 403):
                raise
            continue
        conn.executemany(
            "INSERT OR REPLACE INTO market_daily(code, date, open, high, low, close, volume, value) VALUES(?,?,?,?,?,?,?,?)",
            [(s["code"], r["date"], r["open"], r["high"], r["low"], r["close"], r["volume"], r["value"]) for r in rows])
        if full:
            conn.execute("UPDATE market_stocks SET full_since=? WHERE code=?", (start_all, s["code"]))
        conn.commit()
        saved += len(rows)
        if i % 50 == 0 or i == len(stocks):
            log(f"전 종목 일봉 {i}/{len(stocks)} — 이번에 {saved:,}개 저장, 실패 {failed}")
    mark_run(conn, "marketdaily", config.now_kst().isoformat(), f"{len(stocks)}종목 {saved}개 실패 {failed}")
    conn.commit()
    return {"stocks": len(stocks), "saved": saved, "failed": failed}


# ---------------------------------------------------------------- 시장 전체 공시 (하루봉 '공시 다음 날' 조건, 2027-01-02)

def collect_market_events(conn: sqlite3.Connection, years: float, types=("B",), lister=None, today: str = None) -> dict:
    """DART 시장 전체 공시 목록을 market_events 에 받는다 (공시 종류마다 달력 한 달씩, 이어받기).
    받은 달은 다시 안 받는다 — 다만 받은 날로부터 7일 안에 끝나는 달(이번 달·지난달)은 늦게 올라온 공시가 있을 수 있어 다시 받는다.
    DART 키가 없으면 건너뛴다 (실패 아님 → 하루봉 시험은 그대로 돌고 '공시' 규칙표만 '자료 없음')."""
    from .sources import dart

    if lister is None:
        if not config.DART_API_KEY:
            log("공시 이력: DART_API_KEY 가 없어 건너뜀 (stocklab/.env 에 한 줄 넣으면 다음 실행부터 받음)")
            mark_run(conn, "marketevents", config.now_kst().isoformat(), "DART 키 없음")
            conn.commit()
            return {"skipped": "no_key", "saved": 0}
        lister = dart.market_list
    today = today or config.today_str()
    start = (datetime.strptime(today, "%Y%m%d") - timedelta(days=int(365 * years))).strftime("%Y%m%d")
    saved = months = 0
    error = None
    for ty in types:
        for bgn, end in dart.month_chunks(start, today):
            row = conn.execute("SELECT at FROM market_event_months WHERE ty=? AND bgn=? AND end=?", (ty, bgn, end)).fetchone()
            if row and end < (datetime.strptime(row["at"], "%Y%m%d") - timedelta(days=7)).strftime("%Y%m%d"):
                continue
            try:
                items = lister(ty, bgn, end)
            except Exception as e:  # 하루 호출 한도(020)·네트워크 → 받은 데까지 두고 다음 실행에 이어서
                error = str(e)[:200]
                log(f"공시 이력 {ty} {bgn}~{end} 실패 (다음에 이어서): {error}")
                break
            rows = []
            for it in items:
                code = str(it.get("stock_code") or "").strip()
                name = str(it.get("report_nm") or "").strip()
                if len(code) != 6 or not code.isdigit() or not name or name.startswith("["):  # 비상장·정정 공시([기재정정] 등) 빼기
                    continue
                rows.append((it.get("rcept_no"), code, it.get("corp_name"), it.get("corp_cls"), name, it.get("rcept_dt"), ty))
            conn.executemany("INSERT OR REPLACE INTO market_events (rcept_no,code,corp_name,corp_cls,report_nm,rcept_dt,ty) VALUES (?,?,?,?,?,?,?)", rows)
            conn.execute("INSERT OR REPLACE INTO market_event_months (ty,bgn,end,rows,at) VALUES (?,?,?,?,?)", (ty, bgn, end, len(rows), today))
            conn.commit()
            saved += len(rows)
            months += 1
        if error:
            break
    total = conn.execute("SELECT COUNT(*) n, MIN(rcept_dt) lo, MAX(rcept_dt) hi FROM market_events").fetchone()
    note = f"이번에 {months}달 {saved}개 · 전체 {total['n']}개 ({total['lo']}~{total['hi']})" + (f" · 멈춤: {error}" if error else "")
    log("공시 이력: " + note)
    mark_run(conn, "marketevents", config.now_kst().isoformat(), note)
    conn.commit()
    return {"saved": saved, "months": months, "total": total["n"], "error": error}
