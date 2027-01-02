"""주식 하루봉(일봉) 과거 시험기 — 규칙표(JSON) 하나 → 결과 (순수 로직, DB·인터넷 없음 → 테스트 가능).

2026-12-28 주식팀 팀장 첫 임무 a. 코인 과거 시험(cointrade/backtest.mjs)과 같은 판정 기준을 주식 일봉에 맞춘 것.

미래를 미리 보지 않게
- 신호는 그날 **종가까지** 알 수 있는 값으로만 계산하고, 산 값 = **다음 거래일 시가**.
- 팔기는 매일: 시가가 이미 손절가 아래면 시가에 손절, 그날 저가가 손절가에 닿으면 손절(목표와 같은 날이면 손절 먼저 — 보수적),
  고가가 목표가에 닿으면 목표가, 보유일 상한·이동평균 아래 마감이면 그날 종가.
- 비용 0.43% (매수·매도 수수료 + 매도 세금 + 체결 손해, 모의 직원과 같음).

판정 (전부 맞아야 '통과')
- 거래 100번 이상 · 비용 뺀 거래당 평균 > 0 · 기간 앞 절반·뒤 절반 평균 모두 > 0
- 대조군보다 나음: 같은 종목·같은 팔기 규칙으로 '아무 날이나' 샀을 때의 거래당 평균보다 높아야 '사는 조건'이 값을 한 것
- 그냥 보유보다 돈이 더 불어남 (코인팀 기준과 같게, 12/28): 동시 보유 칸마다 돈을 똑같이 나눠 거래 순서대로 불린 배수 >
  같은 기간 종목 전체를 같은 비중으로 사서 들고 있었던 배수 (근사: 칸이 늘 차 있다고 봄 → 돈 배수는 실제보다 클 수 있음)
- 운 보정: 지금까지 시험한 규칙표 수 N 만큼 기준을 높인다 (본페로니, 거래당 순수익의 t 값 ≥ 정규분포 1−0.05/(2N) 점)
- 참고로 함께 적음 (판정엔 안 씀): 하락장 구간 성적(종목 전체 같은 비중 지수가 120일선 아래인 날 산 거래),
  상장 폐지 종목 빠짐 여부(stocklab 은 지금 종목만 있어 '빠짐 — 결과가 좋게 나올 수 있음').
"""
from __future__ import annotations

import math
import random
from statistics import NormalDist

COST = 0.43
MIN_TRADES = 100
ALPHA = 0.05

# 규칙표 칸 (모르는 칸이 있으면 실패 — 주식·코인 규칙표와 같은 원칙)
COND_TYPES = {
    "near_high": ("n", "gte"),          # 종가 / 최근 n일 최고가 ≥ gte (52주 신고가 근접: n=250, gte=0.95)
    "breakout": ("n",),                 # 종가 > 어제까지 n일 최고가 (신고가 돌파)
    "above_ma": ("n",),                 # 종가 > n일 이동평균
    "ma_order": ("fast", "slow"),       # 빠른 이동평균 > 느린 이동평균 (추세)
    "ret": ("n", "min", "max"),         # 최근 n일 수익률(%) 이 min~max (null 이면 그쪽 제한 없음)
    "near_ma": ("n", "within"),         # 종가가 n일선 위로 within% 안 (눌림목)
    "volume_x": ("n", "gte"),           # 오늘 거래대금 / 최근 n일 평균 ≥ gte
    "rsi": ("n", "min", "max"),         # RSI(n) 이 min~max
    "max_day_ret": ("n", "max"),        # 최근 n일(오늘 포함) 하루 수익률 중 가장 큰 것(%) ≤ max — 복권형 주식 빼기 (MAX 효과, 12/30)
    "volume_low": ("n", "lte"),         # 오늘 거래대금 / 어제까지 n일 평균 ≤ lte — 거래가 말라붙은 날 (한국 저거래량 프리미엄, 12/31)
    "event": ("match", "days"),         # 최근 days 거래일 안(그날 포함, 쉬는 날 공시는 다음 거래일로)에 공시 이름에 match 가 든 DART 공시 (2027-01-02)
}
RANK_KEYS = ("near_high", "ret", "volume_x", "value")
TOP = {"id", "name", "kind", "source", "universe", "entry", "rank", "exit", "portfolio"}


class SpecError(ValueError):
    pass


def check_spec(spec: dict) -> dict:
    """규칙표 검사 (엄격). 고쳐진 사본을 돌려준다."""
    if not isinstance(spec, dict):
        raise SpecError("규칙표가 객체가 아니에요")
    bad = set(spec) - TOP
    if bad:
        raise SpecError("모르는 칸: %s" % ", ".join(sorted(bad)))
    for k in ("id", "name", "entry", "exit"):
        if k not in spec:
            raise SpecError("%s 칸이 없어요" % k)
    conds = spec["entry"].get("all") if isinstance(spec["entry"], dict) else None
    if not conds or not isinstance(conds, list):
        raise SpecError("entry.all 에 조건이 하나 이상 있어야 해요")
    if set(spec["entry"]) - {"all"}:
        raise SpecError("entry 에는 all 만 써요")
    for c in conds:
        t = c.get("type")
        if t not in COND_TYPES:
            raise SpecError("모르는 조건: %s" % t)
        extra = set(c) - {"type", *COND_TYPES[t]}
        if extra:
            raise SpecError("%s 조건의 모르는 칸: %s" % (t, ", ".join(sorted(extra))))
        for k in COND_TYPES[t]:
            if k not in c:
                raise SpecError("%s 조건에 %s 가 없어요" % (t, k))
        if t == "event" and (not isinstance(c["match"], str) or not c["match"].strip() or not isinstance(c["days"], int) or c["days"] < 1):
            raise SpecError("event 조건: match 는 공시 이름 글자, days 는 1 이상 정수")
    ex = spec["exit"]
    allowed = {"tp", "sl", "max_days", "below_ma"}
    if set(ex) - allowed:
        raise SpecError("exit 의 모르는 칸: %s" % ", ".join(sorted(set(ex) - allowed)))
    if not ex.get("max_days") or int(ex["max_days"]) < 1:
        raise SpecError("exit.max_days 가 1 이상이어야 해요")
    u = spec.get("universe") or {}
    if set(u) - {"min_value", "min_price"}:
        raise SpecError("universe 의 모르는 칸")
    r = spec.get("rank") or {"by": "value"}
    if r.get("by") not in RANK_KEYS or set(r) - {"by", "n", "order"} or r.get("order", "desc") not in ("desc", "asc"):
        raise SpecError("rank.by 는 %s 중 하나" % ", ".join(RANK_KEYS))
    p = spec.get("portfolio") or {}
    if set(p) - {"max_positions", "max_new_per_day"}:
        raise SpecError("portfolio 의 모르는 칸")
    out = dict(spec)
    out["universe"] = {"min_value": float(u.get("min_value", 1e9)), "min_price": float(u.get("min_price", 1000))}
    out["rank"] = {"by": r.get("by", "value"), "n": int(r.get("n", 20)), "order": r.get("order", "desc")}
    out["portfolio"] = {"max_positions": int(p.get("max_positions", 10)), "max_new_per_day": int(p.get("max_new_per_day", 5))}
    return out


# ---------------------------------------------------------------- 지표 (그날까지의 값만, 종목마다 한 번 계산해 기억)
from bisect import bisect_right
from collections import deque


def _prefix(cache, key, xs):
    k = ("pre", key)
    if k not in cache:
        acc, out = 0.0, [0.0]
        for x in xs:
            acc += x or 0
            out.append(acc)
        cache[k] = out
    return cache[k]


def _ma(closes, i, n, cache=None):
    if i + 1 < n:
        return None
    if cache is None:
        return sum(closes[i - n + 1:i + 1]) / n
    pre = _prefix(cache, "c", closes)
    return (pre[i + 1] - pre[i + 1 - n]) / n


def _rolling_max(cache, bars, n):
    """rmax[i] = bars[i-n+1..i] 최고가 (단조 덱, O(길이))."""
    k = ("hi", n)
    if k not in cache:
        out, dq = [], deque()
        for i, b in enumerate(bars):
            while dq and bars[dq[-1]]["high"] <= b["high"]:
                dq.pop()
            dq.append(i)
            if dq[0] <= i - n:
                dq.popleft()
            out.append(bars[dq[0]]["high"])
        cache[k] = out
    return cache[k]


def _rsi(closes, i, n):
    if i < n:
        return None
    gain = loss = 0.0
    for k in range(i - n + 1, i + 1):
        d = closes[k] - closes[k - 1]
        if d > 0:
            gain += d
        else:
            loss -= d
    if loss == 0:
        return 100.0
    rs = (gain / n) / (loss / n)
    return 100 - 100 / (1 + rs)


def uses_events(spec: dict) -> bool:
    return any(c.get("type") == "event" for c in (spec.get("entry") or {}).get("all") or [])


def _event_hit(bars, i, cond, cache):
    """공시(rcept_dt, 이름) 중 (i−days 번째 날, i 번째 날] 에 받은 것이 있나. 공시는 시각이 없어 그날 종가 신호 → 다음 날 시가에 산다
    (장 뒤 공시도 다음 날 아침 전엔 알 수 있음 → 미래를 미리 보지 않음)."""
    ev = cache.get("ev") or ()
    if not ev:
        return False, 0
    k = ("evd",)
    if k not in cache:
        cache[k] = [d for d, _ in ev]
    dates = cache[k]
    days = int(cond["days"])
    hi = bars[i]["date"]
    lo = bars[i - days]["date"] if i - days >= 0 else ""
    a, b = bisect_right(dates, lo), bisect_right(dates, hi)
    n = sum(1 for j in range(a, b) if cond["match"] in ev[j][1])
    return n > 0, n


def features(bars: list, i: int, cond: dict, cache: dict):
    """조건 하나가 i 번째 날 종가 기준으로 맞는지 + 순위용 값."""
    closes = cache.setdefault("c", [b["close"] for b in bars])
    t = cond["type"]
    c = closes[i]
    if t == "near_high":
        n = int(cond["n"])
        if i + 1 < n:
            return False, None
        hi = _rolling_max(cache, bars, n)[i]
        v = c / hi if hi else 0
        return v >= float(cond["gte"]), v
    if t == "breakout":
        n = int(cond["n"])
        if i < n:
            return False, None
        hi = _rolling_max(cache, bars, n)[i - 1]
        return c > hi, None
    if t == "above_ma":
        m = _ma(closes, i, int(cond["n"]), cache)
        return m is not None and c > m, None
    if t == "ma_order":
        f, s = _ma(closes, i, int(cond["fast"]), cache), _ma(closes, i, int(cond["slow"]), cache)
        return f is not None and s is not None and f > s, None
    if t == "ret":
        n = int(cond["n"])
        if i < n or not closes[i - n]:
            return False, None
        r = (c / closes[i - n] - 1) * 100
        lo, hi = cond.get("min"), cond.get("max")
        return (lo is None or r >= lo) and (hi is None or r <= hi), r
    if t == "near_ma":
        m = _ma(closes, i, int(cond["n"]), cache)
        if m is None:
            return False, None
        d = (c / m - 1) * 100
        return 0 <= d <= float(cond["within"]), d
    if t == "volume_x":
        n = int(cond["n"])
        if i < n:
            return False, None
        pre = cache.get(("pre", "v")) or _prefix(cache, "v", [b.get("value") or 0 for b in bars])
        avg = (pre[i] - pre[i - n]) / n
        v = (bars[i].get("value") or 0) / avg if avg else 0
        return v >= float(cond["gte"]), v
    if t == "volume_low":
        n = int(cond["n"])
        if i < n:
            return False, None
        pre = cache.get(("pre", "v")) or _prefix(cache, "v", [b.get("value") or 0 for b in bars])
        avg = (pre[i] - pre[i - n]) / n
        if not avg:
            return False, None
        v = (bars[i].get("value") or 0) / avg
        return v <= float(cond["lte"]), v
    if t == "rsi":
        r = _rsi(closes, i, int(cond["n"]))
        if r is None:
            return False, None
        lo, hi = cond.get("min"), cond.get("max")
        return (lo is None or r >= lo) and (hi is None or r <= hi), r
    if t == "event":
        return _event_hit(bars, i, cond, cache)
    if t == "max_day_ret":
        n = int(cond["n"])
        if i < n:
            return False, None
        k = ("maxret", n)
        if k not in cache:
            day = [None] + [((closes[j] / closes[j - 1] - 1) * 100 if closes[j - 1] else 0.0) for j in range(1, len(closes))]
            out, dq = [None] * len(closes), deque()
            for j in range(1, len(closes)):
                while dq and day[dq[-1]] <= day[j]:
                    dq.pop()
                dq.append(j)
                if dq[0] <= j - n:
                    dq.popleft()
                out[j] = day[dq[0]]
            cache[k] = out
        m = cache[k][i]
        return m is not None and m <= float(cond["max"]), m
    raise SpecError(t)


def signal(spec: dict, bars: list, i: int, cache: dict):
    """i 번째 날 종가 기준 사는 조건이 다 맞으면 (True, 순위값)."""
    b = bars[i]
    u = spec["universe"]
    if b["close"] < u["min_price"] or (b.get("value") or 0) < u["min_value"]:
        return False, None
    rank_v = b.get("value") or 0
    for c in spec["entry"]["all"]:
        ok, v = features(bars, i, c, cache)
        if not ok:
            return False, None
        if c["type"] == spec["rank"]["by"] and v is not None:
            rank_v = v
    if spec["rank"]["by"] == "volume_x" and not any(c["type"] == "volume_x" for c in spec["entry"]["all"]):
        _, rank_v = features(bars, i, {"type": "volume_x", "n": spec["rank"]["n"], "gte": 0}, cache)
    return True, rank_v


def latest_signals(spec: dict, series: dict, top: int = 10, events: dict = None) -> dict:
    """마지막 날(자료 맨 끝 날짜) 종가로 사는 조건이 맞는 종목 → 다음 날 시가에 살 후보 (순위 순, 12/31).
    과거 시험과 같은 signal() 이라 시험한 규칙과 오늘 신호가 같다. 모의 스윙 직원(일봉 신호 → 다음 날 매수)이 쓸 자리."""
    spec = check_spec(spec)
    last = max((bars[-1]["date"] for bars in series.values() if bars), default=None)
    cands = []
    for c, bars in series.items():
        if not bars or bars[-1]["date"] != last:
            continue  # 오늘 거래가 없던 종목(거래 정지 등)은 빼기
        ok, rv = signal(spec, bars, len(bars) - 1, {"ev": (events or {}).get(c, ())})
        if ok:
            cands.append((rv if rv is not None else 0, c, bars[-1]["close"]))
    cands.sort(reverse=spec["rank"]["order"] == "desc")
    return {"date": last, "n": len(cands), "buy_per_day": spec["portfolio"]["max_new_per_day"],
            "top": [{"code": c, "rank_value": round(rv, 4) if isinstance(rv, float) else rv, "close": px} for rv, c, px in cands[:top]]}


def exit_trade(spec: dict, bars: list, entry_i: int, cache: dict):
    """entry_i 날 시가에 산 거래를 팔기 규칙으로 끝까지 → (나간 날 번호, 값, 이유)."""
    ex = spec["exit"]
    entry = bars[entry_i]["open"]
    stop = entry * (1 - ex["sl"] / 100.0) if ex.get("sl") else None
    target = entry * (1 + ex["tp"] / 100.0) if ex.get("tp") else None
    closes = cache.setdefault("c", [b["close"] for b in bars])
    last = min(len(bars) - 1, entry_i + int(ex["max_days"]) - 1)
    for k in range(entry_i, last + 1):
        b = bars[k]
        if k > entry_i and stop and b["open"] <= stop:
            return k, b["open"], "손절(시가)"
        if stop and b["low"] <= stop:
            return k, stop, "손절"
        if k > entry_i and target and b["open"] >= target:
            return k, b["open"], "목표(시가)"
        if target and b["high"] >= target:
            return k, target, "목표"
        if ex.get("below_ma"):
            m = _ma(closes, k, int(ex["below_ma"]), cache)
            if m is not None and b["close"] < m:
                return k, b["close"], "%d일선 아래" % int(ex["below_ma"])
    if last == len(bars) - 1 and last < entry_i + int(ex["max_days"]) - 1:
        return None  # 아직 안 끝난 거래 (시험 끝)
    return last, bars[last]["close"], "보유일 끝"


def market_bear_days(series: dict) -> set:
    """종목 전체 같은 비중 지수(일간 수익률 평균을 이어 붙인 것)가 120일선 아래인 날 = 하락장."""
    by_day = {}
    for bars in series.values():
        for j in range(1, len(bars)):
            p = bars[j - 1]["close"]
            if p:
                by_day.setdefault(bars[j]["date"], []).append(bars[j]["close"] / p - 1)
    days = sorted(by_day)
    lvl, idx = 1.0, []
    for d in days:
        r = by_day[d]
        lvl *= 1 + sum(r) / len(r)
        idx.append(lvl)
    bear = set()
    for j, d in enumerate(days):
        if j + 1 >= 120:
            ma = sum(idx[j - 119:j + 1]) / 120
            if idx[j] < ma:
                bear.add(d)
    return bear


def buy_and_hold(series: dict, first: str, last: str):
    """시험 기간 첫날 종가에 종목 전체를 같은 비중으로 사서 마지막 날까지 들고 있었으면 (%, 비용 1번)."""
    rets = []
    for bars in series.values():
        a = next((b for b in bars if b["date"] >= first), None)
        z = next((b for b in reversed(bars) if b["date"] <= last), None)
        if a and z and a["close"] and z["date"] > a["date"]:
            rets.append((z["close"] / a["close"] - 1) * 100 - COST)
    return sum(rets) / len(rets) if rets else None


def run(spec: dict, series: dict, seed: int = 7, events: dict = None) -> dict:
    """series = {종목코드: [일봉 오래된 순 {date, open, high, low, close, value}]} → 결과.
    events = {종목코드: [(YYYYMMDD, 공시 이름)] 날짜 순} — 'event' 조건 규칙표만 씀."""
    spec = check_spec(spec)
    events = events or {}
    caches = {c: {"ev": events.get(c, ())} for c in series}
    idx_of = {c: {b["date"]: i for i, b in enumerate(bars)} for c, bars in series.items()}
    days = sorted({b["date"] for bars in series.values() for b in bars})
    pos = {}  # 종목 → 나가는 날 (그날까지 들고 있음)
    trades = []
    pm = spec["portfolio"]
    for d in days:
        # 오늘 나가는 거래 정리
        for c in [c for c, out in pos.items() if out <= d]:
            del pos[c]
        cands = []
        for c, bars in series.items():
            i = idx_of[c].get(d)
            if i is None or i + 1 >= len(bars) or c in pos:
                continue
            ok, rv = signal(spec, bars, i, caches[c])
            if ok:
                cands.append((rv if rv is not None else 0, c, i))
        cands.sort(reverse=spec["rank"]["order"] == "desc")
        room = min(pm["max_new_per_day"], pm["max_positions"] - len(pos))
        for rv, c, i in cands[:max(0, room)]:
            bars = series[c]
            r = exit_trade(spec, bars, i + 1, caches[c])
            if not r:
                continue
            k, px, why = r
            entry = bars[i + 1]["open"]
            if not entry:
                continue
            gross = (px / entry - 1) * 100
            trades.append({"code": c, "signal_date": d, "entry_date": bars[i + 1]["date"], "exit_date": bars[k]["date"],
                           "days": k - (i + 1) + 1, "entry": entry, "exit": px, "why": why,
                           "ret_pct": gross, "net_pct": gross - COST})
            pos[c] = bars[k]["date"]
    # 대조군: 같은 종목·같은 팔기 규칙으로 '아무 날이나' (거래마다 같은 종목의 다른 날 하나, 시드 고정)
    rng = random.Random(seed)
    ctrl = []
    for t in trades:
        bars = series[t["code"]]
        for _ in range(30):  # 시험 끝에 걸려 안 끝나는 날이면 다른 날
            k0 = rng.randrange(0, max(1, len(bars) - 2))
            r = exit_trade(spec, bars, k0 + 1, caches[t["code"]]) if k0 + 1 < len(bars) else None
            if r and bars[k0 + 1]["open"]:
                ctrl.append((r[1] / bars[k0 + 1]["open"] - 1) * 100 - COST)
                break
    bear = market_bear_days(series)
    return {"spec": spec, "trades": trades, "control": ctrl, "bear_days": bear, "days": days}


def mean(xs):
    return sum(xs) / len(xs) if xs else None


def t_stat(xs):
    n = len(xs)
    if n < 2:
        return None
    m = mean(xs)
    v = sum((x - m) ** 2 for x in xs) / (n - 1)
    return m / math.sqrt(v / n) if v > 0 else None


def t_needed(n_tests: int) -> float:
    """시험한 규칙표 수만큼 높인 t 기준 (본페로니, 한쪽 검정 아님 — 보수적)."""
    return NormalDist().inv_cdf(1 - ALPHA / (2 * max(1, n_tests)))


def summarize(res: dict, series: dict, n_tests: int = 1, survivorship_free: bool = False) -> dict:
    tr = sorted(res["trades"], key=lambda t: t["entry_date"])
    nets = [t["net_pct"] for t in tr]
    n = len(nets)
    half = n // 2
    bear = [t["net_pct"] for t in tr if t["signal_date"] in res["bear_days"]]
    cum = peak = dd = 0.0
    for x in nets:
        cum += x
        peak = max(peak, cum)
        dd = min(dd, cum - peak)
    ts = t_stat(nets)
    need = t_needed(n_tests)
    first, last = (tr[0]["entry_date"], tr[-1]["exit_date"]) if tr else (None, None)
    s = {
        "n": n, "win_pct": (100.0 * sum(1 for x in nets if x > 0) / n) if n else None,
        "net_mean": mean(nets), "first_half": mean(nets[:half]) if half else None, "second_half": mean(nets[half:]) if n else None,
        "control_mean": mean(res["control"]), "bear_n": len(bear), "bear_mean": mean(bear),
        "hold_days": mean([t["days"] for t in tr]), "max_dd": dd if n else None,
        "t": ts, "t_needed": need, "n_tests": n_tests,
        "buy_hold": buy_and_hold(series, first, last) if tr else None,
        "from": first, "to": last, "stocks": len(series),
        "survivorship_free": survivorship_free,
    }
    frac = 1.0 / max(1, res["spec"]["portfolio"]["max_positions"])
    eq = 1.0
    for x in nets:
        eq *= 1 + frac * x / 100.0
    s["money_x"] = eq if n else None
    s["hold_x"] = 1 + s["buy_hold"] / 100.0 if s["buy_hold"] is not None else None
    s["verdict"] = verdict(s)
    return s


def verdict(s: dict) -> dict:
    p = lambda x: "-" if x is None else "%+.2f%%" % x  # noqa: E731
    if not s["n"]:
        return {"verdict": "자료 없음", "why": "조건에 맞는 날이 없어요"}
    checks = [
        ("거래 %d번 (%d번 필요)" % (s["n"], MIN_TRADES), s["n"] >= MIN_TRADES),
        ("평균 %s" % p(s["net_mean"]), (s["net_mean"] or 0) > 0),
        ("앞 %s · 뒤 %s" % (p(s["first_half"]), p(s["second_half"])), (s["first_half"] or 0) > 0 and (s["second_half"] or 0) > 0),
        ("대조군 %s 보다 나음" % p(s["control_mean"]), s["control_mean"] is None or (s["net_mean"] or 0) > s["control_mean"]),
        ("돈 %s배 vs 그냥 보유 %s배" % ("-" if s.get("money_x") is None else "%.2f" % s["money_x"], "-" if s.get("hold_x") is None else "%.2f" % s["hold_x"]),
         s.get("hold_x") is None or (s.get("money_x") or 0) > s["hold_x"]),
        ("t %s ≥ %.2f (시험 %d개 운 보정)" % ("-" if s["t"] is None else "%.2f" % s["t"], s["t_needed"], s["n_tests"]), s["t"] is not None and s["t"] >= s["t_needed"]),
    ]
    fails = [w for w, ok in checks if not ok]
    if not fails:
        return {"verdict": "통과", "why": " · ".join(w for w, _ in checks)}
    if s["n"] < MIN_TRADES and all(ok for w, ok in checks[1:5]):
        return {"verdict": "보류", "why": "거래 부족 — " + " · ".join(fails)}
    return {"verdict": "탈락", "why": " · ".join(fails)}
