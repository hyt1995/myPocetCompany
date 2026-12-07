"""분석 순수 로직 (DB·인터넷 없음 → 테스트 가능).

이벤트 정의
- 대장주 = 그날 테마 안에서 거래대금 1위 (그날 데이터만 보고 정하니까 미래를 미리 보는 문제가 없다)
- 이벤트 = 대장주 고가가 전일 종가 대비 +threshold% 이상인 날
- 첫 급등만 = 같은 테마에서 직전 gap 거래일 안에 이벤트가 있었으면 제외
"""
from __future__ import annotations

from datetime import datetime

MARKET_OPEN = "0900"


def pct(a: float, b: float):
    return (a / b - 1.0) * 100.0 if b else None


def calendar(daily: dict) -> list:
    """daily = {code: {date: row}} → 거래일 목록."""
    days = set()
    for rows in daily.values():
        days.update(rows)
    return sorted(days)


def prev_row(rows: dict, dates: list, date: str):
    """그 종목의 date 직전 거래일 행."""
    i = _bisect_left(dates, date)
    return rows[dates[i - 1]] if i > 0 else None


def _bisect_left(a: list, x) -> int:
    lo, hi = 0, len(a)
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] < x:
            lo = mid + 1
        else:
            hi = mid
    return lo


def find_events(daily: dict, threshold: float = 5.0, gap: int = 5) -> list:
    cal = calendar(daily)
    sorted_dates = {code: sorted(rows) for code, rows in daily.items()}
    events = []
    last_idx = None
    for idx, date in enumerate(cal):
        best = None
        for code, rows in daily.items():
            row = rows.get(date)
            if not row:
                continue
            prev = prev_row(rows, sorted_dates[code], date)
            if not prev or not prev["close"]:
                continue
            cand = {
                "code": code,
                "date": date,
                "prev_date": prev["date"],
                "prev_close": prev["close"],
                "high_pct": pct(row["high"], prev["close"]),
                "close_pct": pct(row["close"], prev["close"]),
                "value": row.get("value") or row["close"] * row.get("volume", 0),
            }
            if best is None or (cand["value"], cand["high_pct"]) > (best["value"], best["high_pct"]):
                best = cand
        if not best or best["high_pct"] is None or best["high_pct"] < threshold:
            continue
        if last_idx is not None and idx - last_idx <= gap:
            last_idx = idx  # 연속 급등 구간은 첫날만, 구간이 이어지면 계속 미룬다
            continue
        events.append(best)
        last_idx = idx
    return events


def first_cross(minutes: list, prev_close: float, threshold: float = 5.0):
    """분봉(오래된 순)에서 처음으로 고가가 전일 종가 +threshold% 이상이 된 분."""
    target = prev_close * (1 + threshold / 100.0)
    for m in minutes:
        if m["high"] >= target:
            return m["ts"]
    return None


def minutes_between(a: str, b: str) -> float:
    fa = datetime.strptime(a[:12], "%Y%m%d%H%M")
    fb = datetime.strptime(b[:12], "%Y%m%d%H%M")
    return (fb - fa).total_seconds() / 60.0


def lag_case(event_date: str, t0, t5) -> dict:
    """뉴스 시각(t0)부터 +5% 도달(t5)까지.

    case
    - gap_open: 장 시작 첫 분에 이미 +5% (뉴스가 장 전에 나왔고, 따라 살 기회가 거의 없음)
    - premarket_news: 뉴스가 장 시작 전(전날 장 마감 후~당일 9시), 장중에 +5%
    - intraday_news: 장중 뉴스 → 몇 분 뒤 +5%
    - price_first: +5% 전에 원인 뉴스가 없음 (가격이 먼저 움직임)
    lag_min: 뉴스(장 전이면 9:00) → +5% 까지 분
    """
    if not t5:
        return {"case": "no_minute_data", "lag_min": None}
    open_ts = event_date + MARKET_OPEN
    if t5[8:] <= "0901":
        return {"case": "gap_open", "lag_min": 0.0 if t0 else None}
    if not t0:
        return {"case": "price_first", "lag_min": None}
    if t0 < open_ts:
        return {"case": "premarket_news", "lag_min": minutes_between(open_ts, t5)}
    return {"case": "intraday_news", "lag_min": minutes_between(t0, t5)}


def follower_stats(rows: dict, dates: list, event_date: str, horizon: int = 5, threshold: float = 5.0) -> dict:
    """수혜주 후보 한 종목의 이벤트 날 전후 움직임.

    ret_d0: 이벤트 날 종가 수익률(전일 대비)
    hold_k: 이벤트 날 종가에 사서 k거래일 뒤 종가에 판 수익률
    nextopen_k: 다음 날 시가에 사서 k거래일 뒤 종가에 판 수익률
    first_hit_day: 이벤트 날(0)부터 며칠째에 처음 고가가 전일 대비 +threshold% 였는지
    value_ratio: 이벤트 날 거래대금 / 직전 20거래일 평균
    """
    if event_date not in rows:
        return {}
    i = dates.index(event_date)
    d0 = rows[event_date]
    prev = rows[dates[i - 1]] if i > 0 else None
    out = {
        "ret_d0": pct(d0["close"], prev["close"]) if prev else None,
        "high_d0": pct(d0["high"], prev["close"]) if prev else None,
    }
    past = [rows[d].get("value") or 0 for d in dates[max(0, i - 20):i]]
    avg = sum(past) / len(past) if past else 0
    out["value_ratio"] = (d0.get("value") or 0) / avg if avg else None
    nxt = rows[dates[i + 1]] if i + 1 < len(dates) else None
    first_hit = None
    for k in range(0, horizon + 1):
        if i + k >= len(dates):
            break
        day = rows[dates[i + k]]
        before = rows[dates[i + k - 1]] if i + k - 1 >= 0 else None
        if first_hit is None and before and pct(day["high"], before["close"]) >= threshold:
            first_hit = k
        if k >= 1:
            out[f"hold_{k}"] = pct(day["close"], d0["close"])
            out[f"nextopen_{k}"] = pct(day["close"], nxt["open"]) if nxt and nxt["open"] else None
    out["first_hit_day"] = first_hit
    return out


def median(values: list):
    vals = sorted(v for v in values if v is not None)
    if not vals:
        return None
    n = len(vals)
    return vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2


def mean(values: list):
    vals = [v for v in values if v is not None]
    return sum(vals) / len(vals) if vals else None
