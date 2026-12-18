"""분석 순수 로직 (DB·인터넷 없음 → 테스트 가능).

이벤트 정의
- 대장주 = 그날 테마 안에서 거래대금 1위 (그날 데이터만 보고 정하니까 미래를 미리 보는 문제가 없다)
- 이벤트 = 대장주 고가가 전일 종가 대비 +threshold% 이상인 날
- 첫 급등만 = 같은 테마에서 직전 gap 거래일 안에 이벤트가 있었으면 제외
"""
from __future__ import annotations

from datetime import datetime, timedelta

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


def add_minutes(ts: str, n: float) -> str:
    t = datetime.strptime(ts[:12], "%Y%m%d%H%M") + timedelta(minutes=n)
    return t.strftime("%Y%m%d%H%M")


def entry_ts(event_date: str, news_ts: str, delay_min: float) -> str:
    """뉴스를 보고 우리 프로그램이 실제로 살 수 있는 가장 이른 분.

    장 전 뉴스(전날 장 마감 후 ~ 당일 9시)는 9:00 부터 센다.
    delay_min = 수집 간격 + 판단 간격 (지금 장중 뉴스 후보 10분 + 매매 판단 5분 = 15분).
    """
    open_ts = event_date + MARKET_OPEN
    base = news_ts if news_ts and news_ts[:12] > open_ts else open_ts
    return add_minutes(base, delay_min)


def entry_sim(minutes: list, prev_close: float, at: str, tp: float, sl: float,
              close_at: str = "1510", cost: float = 0.43):
    """at 분의 시가에 샀다고 치고, 그날 분봉으로 목표(+tp%)·손절(-sl%)·시간 청산(close_at)을 따라간다.

    stocktrade 모의매매 규칙(목표·손절·15:10 정리)과 같은 순서. 한 분봉 안에서 목표와 손절이 같이 닿으면
    손절로 본다(보수적). 시가가 이미 손절가 아래(위)면 그 시가로 판다.
    cost = 사고팔 때 비용 % (수수료 0.015%×2 + 매도세 0.20% + 모의 체결 ±0.1%×2 ≈ 0.43).
    return None = 그 시각 뒤 분봉이 없거나 청산 시각을 넘김(못 삼).
    """
    bars = [m for m in minutes if m["ts"][:12] >= at[:12]]
    if not bars or bars[0]["ts"][8:12] >= close_at:
        return None
    first = bars[0]
    entry = first.get("open") or first["close"]
    if not entry:
        return None
    stop = entry * (1 - sl / 100.0)
    target = entry * (1 + tp / 100.0)
    hi, lo = entry, entry
    exit_price, reason, exit_ts = None, None, None
    for m in bars:
        o = m.get("open") or m["close"]
        if m is not first and o <= stop:
            exit_price, reason = o, "손절"
        elif m["low"] <= stop:
            exit_price, reason = stop, "손절"
        elif m is not first and o >= target:
            exit_price, reason = o, "목표"
        elif m["high"] >= target:
            exit_price, reason = target, "목표"
        hi, lo = max(hi, m["high"]), min(lo, m["low"])
        if reason:
            exit_ts = m["ts"]
            break
        if m["ts"][8:12] >= close_at:
            exit_price, reason, exit_ts = m["close"], "시간 정리", m["ts"]
            break
    if not reason:
        last = bars[-1]
        exit_price, reason, exit_ts = last["close"], "시간 정리", last["ts"]
    ret = pct(exit_price, entry)
    return {
        "entry_ts": first["ts"][:12],
        "entry_price": entry,
        "pre_rise_pct": pct(entry, prev_close),
        "exit_ts": exit_ts[:12],
        "exit_reason": reason,
        "ret_pct": ret,
        "net_pct": ret - cost,
        "mfe_pct": pct(hi, entry),
        "mae_pct": pct(lo, entry),
        "held_min": minutes_between(first["ts"], exit_ts),
    }


def crossed_before(minutes: list, prev_close: float, at: str, threshold: float = 5.0) -> bool:
    """at 분 전에 이미 전일 종가 +threshold% 에 닿았나 (= 들어갈 때 '이미 오른 종목')."""
    target = prev_close * (1 + threshold / 100.0)
    return any(m["high"] >= target for m in minutes if m["ts"][:12] < at[:12])


def entry_summary(rows: list) -> dict:
    """entry_sim 결과(+ crossed 칸) 묶음 → 건수·평균 순수익·승률 등."""
    n = len(rows)
    if not n:
        return {"n": 0}
    nets = [r["net_pct"] for r in rows]
    return {
        "n": n,
        "crossed_pct": 100.0 * sum(1 for r in rows if r.get("crossed")) / n,
        "pre_rise": mean([r["pre_rise_pct"] for r in rows]),
        "net_mean": mean(nets),
        "net_median": median(nets),
        "win_pct": 100.0 * sum(1 for v in nets if v > 0) / n,
        "tp_pct": 100.0 * sum(1 for r in rows if r["exit_reason"] == "목표") / n,
        "sl_pct": 100.0 * sum(1 for r in rows if r["exit_reason"] == "손절") / n,
    }


def entry_verdict(rows: list, min_n: int = 30) -> dict:
    """'뉴스를 보고 우리 속도로 사도 남는가' 프로그램 판정 (참고용, 최종 결정은 사장님).

    - 건수 < min_n → 보류 (우연일 수 있음)
    - 평균 순수익 > 0 이고, 날짜순 앞 절반·뒤 절반 둘 다 평균 순수익 > 0 → 있음
    - 그 밖 → 없음
    """
    n = len(rows)
    if n < min_n:
        return {"verdict": "보류", "why": f"건수 부족 ({n}/{min_n}건) — 우연일 수 있어 판단하지 않음"}
    ordered = sorted(rows, key=lambda r: r["entry_ts"])
    half = n // 2
    a, b = mean([r["net_pct"] for r in ordered[:half]]), mean([r["net_pct"] for r in ordered[half:]])
    allm = mean([r["net_pct"] for r in ordered])
    nums = f"평균 순수익 {allm:+.2f}% (앞 절반 {a:+.2f}%, 뒤 절반 {b:+.2f}%), {n}건"
    if allm > 0 and a > 0 and b > 0:
        return {"verdict": "있음", "why": nums}
    return {"verdict": "없음", "why": nums}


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
