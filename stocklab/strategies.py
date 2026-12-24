"""주식 매매 직원 규칙 과거 시험 (순수 로직, DB·인터넷 없음 → 테스트 가능). 2026-12-24 사장님 지시 "주식 매매 조건들 과거 기반으로 테스트".

stocktrade 의 모의 직원과 같은 사는 조건·팔기(+4% / -2.5% / 15:10, 비용 0.43%)를 stocklab DB 의 과거 분봉에 그대로 적용한다.

미래를 미리 보지 않게 정한 것
- 테마 대장 = 그 테마에서 **전 거래일 거래대금 1위** (장 전에 알 수 있는 값. 그날 거래대금으로 고르면 결과를 보고 고르는 셈).
- 판단은 5분마다(09:05, 09:10 …), 그 시각 전에 끝난 분봉의 종가로. 산 값 = 다음 분봉 시가.
- 대장이 +5% 에 '닿은' 날이 아니라, 판단 시각에 +5% 이상인지로 본다 (실제 직원과 같음).

한계 (보고서에 그대로 적는다)
- 분봉은 stocklab 이 받아 둔 날만 있다 (급등 이벤트 날 + 최근 매일 수집). 그날 분봉이 없는 종목은 못 시험한다 → 건수와 함께 '시험할 수 있었던 날' 수를 보인다.
- 테마 구성은 themes.json 지금 것 (예전 테마 구성은 모른다). 상장폐지 종목은 빠져 있을 수 있다.
- 외국인·기관 수급·뉴스 신호·AI 분석은 과거 자료가 없어 시험하지 않는다 (뉴스는 report 의 Q2-2 가 따로 본다).
- 분봉 안의 순서는 모른다: 한 분봉에서 목표와 손절이 같이 닿으면 손절로 본다 (보수적).
"""
from __future__ import annotations

from .events import entry_sim, pct

COST = 0.43
TP, SL, CLOSE_AT = 4.0, 2.5, "1510"

# 직원 규칙 (stocktrade/protocol.mjs 의 같은 이름 직원과 같은 숫자)
STRATEGIES = [
    {"id": "leader_follow", "name": "대장 추종", "kind": "leader", "min": 5.0, "max": 8.0, "start": "0915", "end": "1330"},
    {"id": "follow_a", "name": "수혜주 A (대장 +5%)", "kind": "follower", "lead": 5.0, "min": -2.0, "max": 3.0, "start": "0915", "end": "1400"},
    {"id": "follow_b", "name": "수혜주 B (대장 +10%)", "kind": "follower", "lead": 10.0, "min": -2.0, "max": 3.0, "start": "0915", "end": "1400"},
    {"id": "follow_c", "name": "수혜주 C (+거래량 3배)", "kind": "follower", "lead": 5.0, "min": 0.0, "max": 2.0, "start": "0915", "end": "1400", "surge": 3.0},
    {"id": "follow_d", "name": "수혜주 D (2일 보유)", "kind": "follower", "lead": 5.0, "min": -2.0, "max": 3.0, "start": "0915", "end": "1400", "hold": 2},
    {"id": "theme_chase", "name": "참고: 테마 종목 +3~15% 추격 (대조군과 비슷)", "kind": "any", "min": 3.0, "max": 15.0, "start": "0910", "end": "1330"},
]
# 넓은 손절 쌍둥이 (2026-12-24 사장님 결정): 사는 조건 같고 팔기만 손절 -5% / 익절 +8%
WIDE = {"tp": 8.0, "sl": 5.0}
STRATEGIES += [dict(s, id=s["id"] + "_wide", name=s["name"] + " · 넓은 손절(-5/+8)", **WIDE)
               for s in list(STRATEGIES) if s["id"] in ("leader_follow", "follow_a", "theme_chase")]
MAX_PER_DAY = 3  # 직원마다 하루 최대 3번


def ticks(start: str, end: str) -> list:
    """'0915'~'1400' 5분 판단 시각 'HHMM' 목록."""
    out = []
    h, m = int(start[:2]), int(start[2:])
    eh, em = int(end[:2]), int(end[2:])
    while (h, m) <= (eh, em):
        out.append("%02d%02d" % (h, m))
        m += 5
        if m >= 60:
            h, m = h + 1, m - 60
    return out


def price_at(minutes: list, date: str, hhmm: str):
    """그 시각 전에 끝난 마지막 분봉의 종가 (분봉 ts = 그 분의 봉 시작)."""
    cut = date + hhmm
    last = None
    for m in minutes:
        if m["ts"][:12] < cut:
            last = m
        else:
            break
    return last["close"] if last else None


ALL_TICKS = ticks("0905", "1430")


def tick_prices(minutes: list, date: str) -> dict:
    """판단 시각마다 그 전에 끝난 마지막 분봉 종가 {HHMM: 가격} (분봉을 한 번만 훑는다)."""
    out, j, last = {}, 0, None
    for t in ALL_TICKS:
        cut = date + t
        while j < len(minutes) and minutes[j]["ts"][:12] < cut:
            last = minutes[j]["close"]
            j += 1
        out[t] = last
    return out


def surge_x(minutes: list, date: str, hhmm: str):
    """그 시각 전에 끝난 마지막 5분봉 거래량 / 그날 앞 5분봉 평균, 오른 봉인지. 5분봉 3개 미만이면 None."""
    cut = date + hhmm
    slots = {}
    for m in minutes:
        if m["ts"][:12] >= cut or m["ts"][8:12] < "0900":
            continue
        hm = int(m["ts"][8:10]) * 60 + int(m["ts"][10:12])
        k = (hm - 9 * 60) // 5
        s = slots.setdefault(k, {"o": m.get("open") or m["close"], "c": m["close"], "v": 0.0, "n": 0})
        s["c"] = m["close"]
        s["v"] += m.get("volume") or 0
        s["n"] += 1
    done = [slots[k] for k in sorted(slots) if slots[k]["n"] >= 4]  # 거의 다 찬 봉만
    if len(done) < 3:
        return None, False
    last, prev = done[-1], done[:-1]
    avg = sum(s["v"] for s in prev) / len(prev)
    if avg <= 0:
        return None, False
    return last["v"] / avg, last["c"] >= last["o"]


def hold_two_days(day1: list, prev_close: float, at: str, next_daily, tp: float = TP, sl: float = SL):
    """수혜주 D: 첫날은 분봉으로 목표·손절, 남으면 다음 거래일 일봉으로 (저가가 손절가 이하면 손절 먼저 — 보수적), 아니면 그날 종가."""
    r = entry_sim(day1, prev_close, at, tp, sl, close_at="1530", cost=COST)
    if not r or r["exit_reason"] != "시간 정리" or not next_daily:
        return r
    entry = r["entry_price"]
    stop, target = entry * (1 - sl / 100.0), entry * (1 + tp / 100.0)
    if next_daily["open"] and next_daily["open"] <= stop:
        px, why = next_daily["open"], "손절(다음날 시가)"
    elif next_daily["low"] <= stop:
        px, why = stop, "손절(다음날)"
    elif next_daily["high"] >= target:
        px, why = target, "목표(다음날)"
    else:
        px, why = next_daily["close"], "2일째 정리"
    ret = pct(px, entry)
    return dict(r, exit_reason=why, ret_pct=ret, net_pct=ret - COST)


def run(themes: dict, daily: dict, minutes_of, has_minutes) -> dict:
    """themes = {테마: [종목코드]}, daily = {code: {date: row}} (row 에 value·close·open·high·low),
    minutes_of(code, date) → 그날 분봉(오래된 순), has_minutes(code, date) → bool.
    반환 {전략 id: {"trades": [...], "days": 시험한 날 수}}."""
    out = {s["id"]: {"trades": [], "days": 0} for s in STRATEGIES}
    dates_of = {c: sorted(rows) for c, rows in daily.items()}
    all_days = sorted({d for rows in daily.values() for d in rows})
    for theme, codes in themes.items():
        codes = [c for c in codes if c in daily]
        if len(codes) < 2:
            continue
        for i, day in enumerate(all_days):
            if i == 0:
                continue
            prev_day = all_days[i - 1]
            # 장 전에 알 수 있는 대장: 전 거래일 거래대금 1위
            pv = [(daily[c].get(prev_day, {}).get("value") or 0, c) for c in codes if daily[c].get(prev_day)]
            if not pv:
                continue
            leader = max(pv)[1]
            have = [c for c in codes if has_minutes(c, day) and daily[c].get(day) and daily[c].get(prev_day)]
            if not have:
                continue
            mins = {c: minutes_of(c, day) for c in have}
            tp_ = {c: tick_prices(mins[c], day) for c in have}
            sx = {}
            prevc = {c: daily[c][prev_day]["close"] for c in have}
            nxt = all_days[i + 1] if i + 1 < len(all_days) else None
            for s in STRATEGIES:
                if s["kind"] in ("leader", "follower") and leader not in have:
                    continue
                if s["kind"] == "follower" and len(have) < 2:
                    continue
                out[s["id"]]["days"] += 1
                bought = set()
                for t in ticks(s["start"], s["end"]):
                    if len(bought) >= MAX_PER_DAY:
                        break
                    if s["kind"] == "follower":
                        lp = tp_[leader].get(t)
                        lchg = pct(lp, prevc[leader]) if lp else None
                        if lchg is None or lchg < s["lead"]:
                            continue
                        pool = [c for c in have if c != leader]
                    elif s["kind"] == "leader":
                        pool, lchg = [leader], None
                    else:
                        pool, lchg = list(have), None
                    for c in pool:
                        if c in bought or len(bought) >= MAX_PER_DAY:
                            continue
                        p = tp_[c].get(t)
                        chg = pct(p, prevc[c]) if p else None
                        if chg is None or not (s["min"] <= chg <= s["max"]):
                            continue
                        vx = None
                        if s.get("surge"):
                            if (c, t) not in sx:
                                sx[(c, t)] = surge_x(mins[c], day, t)
                            vx, up = sx[(c, t)]
                            if vx is None or vx < s["surge"] or not up:
                                continue
                        at = day + t
                        if s.get("hold"):
                            nd = daily[c].get(nxt) if nxt else None
                            r = hold_two_days(mins[c], prevc[c], at, nd, s.get("tp", TP), s.get("sl", SL))
                        else:
                            r = entry_sim(mins[c], prevc[c], at, s.get("tp", TP), s.get("sl", SL), close_at=CLOSE_AT, cost=COST)
                        if not r:
                            continue
                        bought.add(c)
                        out[s["id"]]["trades"].append(dict(r, date=day, code=c, theme=theme, leader=leader,
                                                           leader_chg=round(lchg, 2) if lchg is not None else None,
                                                           chg_at_signal=round(chg, 2), volume_x=round(vx, 2) if vx else None))
    return out


def summarize(trades: list) -> dict:
    """거래 수·승률·비용 뺀 평균·앞뒤 절반 평균·누적 최대 낙폭(거래당 % 를 더한 것)."""
    n = len(trades)
    if not n:
        return {"n": 0, "win_pct": None, "net_mean": None, "first_half": None, "second_half": None, "max_dd": None, "net_sum": None}
    ts = sorted(trades, key=lambda t: (t["date"], t["entry_ts"]))
    nets = [t["net_pct"] for t in ts]
    half = n // 2
    mean = lambda xs: sum(xs) / len(xs) if xs else None  # noqa: E731
    cum = peak = dd = 0.0
    for x in nets:
        cum += x
        peak = max(peak, cum)
        dd = min(dd, cum - peak)
    return {
        "n": n,
        "win_pct": 100.0 * sum(1 for x in nets if x > 0) / n,
        "net_mean": mean(nets),
        "first_half": mean(nets[:half]) if half else None,
        "second_half": mean(nets[half:]),
        "max_dd": dd,
        "net_sum": sum(nets),
        "from": ts[0]["date"], "to": ts[-1]["date"],
    }


def verdict(s: dict, min_n: int = 100) -> dict:
    """지시서 3-4: 과거 시험 전략은 거래 100번 이상 + 비용 뺀 평균 > 0 + 앞·뒤 절반 모두 > 0 → 모의 결과와 같이 볼 '후보'."""
    if not s["n"]:
        return {"verdict": "자료 없음", "why": "시험할 수 있는 날이 없어요 (분봉 부족)"}
    if s["n"] < min_n:
        tag = "좋아 보임" if (s["net_mean"] or 0) > 0 and (s["first_half"] or 0) > 0 and (s["second_half"] or 0) > 0 else "나빠 보임"
        return {"verdict": "보류", "why": "거래 %d번 (%d번 필요) — 지금까지는 %s" % (s["n"], min_n, tag)}
    if s["net_mean"] > 0 and s["first_half"] > 0 and s["second_half"] > 0:
        return {"verdict": "통과", "why": "평균 %+.2f%%, 앞 %+.2f%% · 뒤 %+.2f%%" % (s["net_mean"], s["first_half"], s["second_half"])}
    return {"verdict": "탈락", "why": "평균 %+.2f%%, 앞 %+.2f%% · 뒤 %+.2f%%" % (s["net_mean"], s["first_half"] or 0, s["second_half"] or 0)}
