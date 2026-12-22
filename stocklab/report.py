"""분석 보고서 → stocklab/data/report/ (CSV + summary.md)

Q1 대장주 급등 전에 어떤 뉴스(유형·언론사)가 있었나 + 비교군(같은 유형 뉴스가 났을 때 실제로 오른 비율)
Q2 뉴스가 나오고 몇 분 만에 +기준% 에 닿았나 (분봉이 있는 이벤트만, 최근 약 1년)
Q2-2 뉴스를 보고 '우리 속도'(지연 N분)로 샀다면 목표·손절·15:10 정리까지 분봉으로 따라가 본 순수익 + 판정
Q3 같은 테마 수혜주는 어떻게 움직였나 (사서 k일 들고 있으면?)
"""
from __future__ import annotations

import csv
import datetime
import json
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

from . import events as ev
from .classify import is_catalyst
from .collect import load_daily, load_minutes, log, theme_members

CLOSE = "1530"


def _calendar(conn: sqlite3.Connection) -> list:
    return [r["date"] for r in conn.execute("SELECT DISTINCT date FROM daily ORDER BY date")]


def _next_day(cal: list, date: str):
    i = ev._bisect_left(cal, date)
    if i < len(cal) and cal[i] == date:
        i += 1
    return cal[i] if i < len(cal) else None


def _effect_day(cal: list, published: str, has_time: bool):
    """뉴스가 영향을 줄 수 있는 첫 거래일. 장 마감 후·휴일 기사는 다음 거래일."""
    date = published[:8]
    i = ev._bisect_left(cal, date)
    if i >= len(cal):
        return None
    if cal[i] != date:
        return cal[i]  # 휴일 → 다음 거래일
    if has_time and published[8:12] >= CLOSE:
        return _next_day(cal, date)
    return date


def position_of(news: dict, e: dict) -> str:
    """이벤트 기준 기사 위치."""
    day = news["published"][:8]
    t = news["published"][8:12] if news["has_time"] else None
    cross = e["first_cross"]
    if day < e["prev_date"]:
        return "이전(D-2 이전)"
    if day == e["prev_date"]:
        return "전날 장 마감 후" if t and t >= CLOSE else "전날"
    if day == e["date"]:
        if not t:
            return "당일(시각 모름)"
        if cross:
            return "당일 급등 전" if news["published"][:12] <= cross else "당일 급등 후"
        return "당일 장 전" if t < "0900" else "당일 장중(분봉 없음)"
    return "다음 날 이후"


TRIGGER_POSITIONS = ("전날 장 마감 후", "당일 장 전", "당일 급등 전", "당일(시각 모름)", "당일 장중(분봉 없음)")


def _write(path: Path, rows: list, fields: list) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({k: (round(v, 2) if isinstance(v, float) else v) for k, v in r.items()})


def _fmt(v, digits=1, suffix=""):
    return "-" if v is None else f"{v:.{digits}f}{suffix}"


ENTRY_DEFAULTS = {
    "delays": [0, 5, 10, 15, 30],  # 뉴스 → 매수까지 분
    "our_delay": 15,               # 지금 우리 속도: 장중 뉴스 후보 10분 + 매매 판단 5분
    "tp": 4.0, "sl": 2.5,          # stocktrade 기본 단타 직원과 같은 목표·손절
    "close_at": "1510",            # 15:10 정리
    "cost": 0.43,                  # 수수료 0.015%×2 + 매도세 0.20% + 모의 체결 ±0.1%×2
    "min_n": 30,                   # 이보다 적으면 판정 보류
    "laggard_max": 3.0,            # '덜 오른 종목' = 들어갈 때 전일 대비 +3% 미만
}


def _write_q2_summary(out_dir, o, threshold, by, verdicts) -> None:
    """Q2-2 숫자만 작은 JSON 으로 (노트북 mpc-improve 가 읽어 디지스트에 넣는다. 종목명·기사 없음)."""
    sets = {}
    for kind in ("B", "C"):
        rows = []
        for d in o["delays"]:
            s = ev.entry_summary(by.get((kind, d), []))
            rows.append({"delay_min": d, **{k: (round(v, 2) if isinstance(v, float) else v) for k, v in s.items()}})
        sets[kind] = rows
    doc = {
        "made_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "our_delay": o["our_delay"], "threshold": threshold, "laggard_max": o["laggard_max"],
        "tp": o["tp"], "sl": o["sl"], "cost": o["cost"], "min_n": o["min_n"],
        "sets": sets, "verdict": verdicts,
    }
    with (out_dir / "q2_summary.json").open("w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)


def _entry_section(conn, out_dir, evs, names, members, daily, dates_of, cal, threshold, opt) -> list:
    """Q2-2. 뉴스를 보고 '우리 속도'로 샀다면 (분봉으로 목표·손절·15:10 정리 따라가기).

    A 대장주 급등한 날 (미래를 알고 고른 날이라 실제보다 좋게 나옴 — 상한선)
    B 원인 유형 뉴스가 난 모든 (종목, 날) (급등 여부 모름 — 현실에 가까움, 판정 기준)
    C 대장주가 +기준% 닿은 걸 보고, 같은 테마에서 아직 덜 오른 종목을 샀다면 (그 시각에 알 수 있는 정보만)
    """
    o = dict(ENTRY_DEFAULTS)
    o.update({k: v for k, v in opt.items() if v is not None})
    cache = {}

    def mins(code, day):
        if (code, day) not in cache:
            cache[(code, day)] = load_minutes(conn, code, day)
        return cache[(code, day)]

    def prev_close(code, day):
        rows = daily.get(code, {})
        p = ev.prev_row(rows, dates_of.get(code, []), day) if day in rows else None
        return p["close"] if p else None

    def sim(code, day, at):
        m = mins(code, day)
        pc = prev_close(code, day)
        if not m or not pc:
            return None
        r = ev.entry_sim(m, pc, at, o["tp"], o["sl"], o["close_at"], o["cost"])
        if r:
            r["crossed"] = ev.crossed_before(m, pc, r["entry_ts"], threshold)
        return r

    def first_news(targets, lo, hi):
        for r in conn.execute(
                "SELECT DISTINCT n.published, n.label, n.press, n.title FROM news n JOIN news_links l ON l.news_id=n.id "
                f"WHERE l.target IN ({','.join('?' * len(targets))}) AND n.has_time=1 AND n.published >= ? AND n.published < ? "
                "ORDER BY n.published", (*targets, lo, hi)):
            if is_catalyst(r["label"] or ""):
                return r
        return None

    rows = []  # q2_entry.csv
    by = defaultdict(list)  # (set, delay) → sims

    def add(kind, delay, theme, day, code, news, r):
        r = dict(r)
        by[(kind, delay)].append(r)
        rows.append({"set": kind, "delay_min": delay, "theme": theme, "date": day, "stock": names.get(code, code),
                     "news_time": news["published"] if news else "", "news_type": news["label"] if news else "",
                     "news_press": news["press"] if news else "", "news_title": news["title"] if news else "", **r})

    # A: 급등한 날 대장주, 전날 장 마감 후 ~ 그날 정리 시각 전 첫 원인 뉴스
    for e in evs:
        news = first_news([f"code:{e['code']}", f"theme:{e['theme']}"], e["prev_date"] + CLOSE, e["date"] + o["close_at"])
        if not news:
            continue
        for d in o["delays"]:
            r = sim(e["code"], e["date"], ev.entry_ts(e["date"], news["published"], d))
            if r:
                add("A", d, e["theme"], e["date"], e["code"], news, r)

    # B: 원인 유형 뉴스가 난 모든 (종목, 첫 영향 거래일) — 그날 첫 기사만
    first_by_day = {}
    for r in conn.execute("SELECT n.published, n.label, n.press, n.title, l.target FROM news n JOIN news_links l ON l.news_id=n.id "
                          "WHERE l.target LIKE 'code:%' AND n.has_time=1 ORDER BY n.published"):
        if not is_catalyst(r["label"] or ""):
            continue
        code = r["target"][5:]
        day = _effect_day(dates_of.get(code, cal), r["published"], True)
        if day and (code, day) not in first_by_day:
            first_by_day[(code, day)] = dict(r)
    theme_of = {c: t for t, cs in members.items() for c in cs}
    for (code, day), news in sorted(first_by_day.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        for d in o["delays"]:
            r = sim(code, day, ev.entry_ts(day, news["published"], d))
            if r:
                add("B", d, theme_of.get(code, ""), day, code, news, r)

    # C: 대장주 +기준% 도달(first_cross) + 지연 뒤, 같은 테마에서 아직 덜 오른 종목
    for e in evs:
        if not e["first_cross"]:
            continue
        for d in o["delays"]:
            at = ev.add_minutes(e["first_cross"], d)
            for code in members.get(e["theme"], []):
                if code == e["code"]:
                    continue
                r = sim(code, e["date"], at)
                if r and r["pre_rise_pct"] is not None and r["pre_rise_pct"] < o["laggard_max"]:
                    add("C", d, e["theme"], e["date"], code, None, r)

    _write(out_dir / "q2_entry.csv", rows,
           ["set", "delay_min", "theme", "date", "stock", "news_time", "news_type", "news_press", "news_title",
            "entry_ts", "entry_price", "pre_rise_pct", "crossed", "exit_ts", "exit_reason", "ret_pct", "net_pct",
            "mfe_pct", "mae_pct", "held_min"])

    set_names = {
        "B": "B. 원인 유형 뉴스가 난 모든 날 (급등 여부 모름 — 판정 기준)",
        "A": "A. 대장주가 급등한 날만 (미래를 알고 고른 날 — 실제보다 좋게 나오는 상한선)",
        "C": f"C. 대장주 +{threshold}% 도달을 보고 같은 테마의 덜 오른 종목(+{o['laggard_max']}% 미만)을 샀다면",
    }
    out = ["## Q2-2. 뉴스를 보고 우리 속도로 샀다면 (분봉 따라가기)", "",
           f"- 그 분의 시가에 사서 목표 +{o['tp']}% · 손절 −{o['sl']}% · {o['close_at'][:2]}:{o['close_at'][2:]} 정리 "
           f"(한 분봉에서 둘 다 닿으면 손절로 봄), 비용 {o['cost']}% 뺀 순수익",
           f"- 지연 = 뉴스(장 전 뉴스는 9:00) → 매수까지 분. 지금 우리 속도는 **{o['our_delay']}분** (장중 뉴스 후보 10분 + 판단 5분)",
           f"- '이미 +{threshold}%' = 살 때 그 종목이 그날 이미 전일 종가 +{threshold}% 에 닿았던 비율 (추격 매수)", ""]
    for kind in ("B", "A", "C"):
        out += [f"### {set_names[kind]}", "",
                f"| 지연 | 건수 | 이미 +{threshold}% | 살 때 상승 | 평균 순수익 | 중앙값 | 승률 | 목표 | 손절 |",
                "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
        for d in o["delays"]:
            s = ev.entry_summary(by.get((kind, d), []))
            if not s["n"]:
                out.append(f"| {d}분 | 0 | - | - | - | - | - | - | - |")
                continue
            out.append(f"| {d}분 | {s['n']} | {_fmt(s['crossed_pct'], 0, '%')} | {_fmt(s['pre_rise'], 1, '%')} | "
                       f"{_fmt(s['net_mean'], 2, '%')} | {_fmt(s['net_median'], 2, '%')} | {_fmt(s['win_pct'], 0, '%')} | "
                       f"{_fmt(s['tp_pct'], 0, '%')} | {_fmt(s['sl_pct'], 0, '%')} |")
        out.append("")
    vb = ev.entry_verdict(by.get(("B", o["our_delay"]), []), o["min_n"])
    vc = ev.entry_verdict(by.get(("C", o["our_delay"]), []), o["min_n"])
    _write_q2_summary(out_dir, o, threshold, by, {"B": vb, "C": vc})
    out += [f"### Q2 판정 (지연 {o['our_delay']}분, 프로그램 계산 — 참고용, 단계 E 를 만들지는 사장님이 결정)", "",
            f"- 뉴스 난 종목을 우리 속도로 사도 남나 (B): **{vb['verdict']}** — {vb['why']}",
            f"- 대장주 급등을 보고 덜 오른 같은 테마 종목 (C): **{vc['verdict']}** — {vc['why']}",
            f"- 기준: {o['min_n']}건 이상 + 평균 순수익 > 0 + 날짜순 앞 절반·뒤 절반 둘 다 > 0 (한쪽만 좋으면 우연일 수 있어 '없음')",
            "- C 는 같은 테마 종목 분봉이 있어야 나와요: `python3 -m stocklab minutes --all-members` (오래 걸림) 또는 매일 수집이 쌓이면 늘어남",
            "- 자세한 목록: q2_entry.csv (set A/B/C, delay_min 마다 한 줄)", ""]
    return out


def build(conn: sqlite3.Connection, out_dir: Path, threshold: float, cost_pct: float, entry: dict = None) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    names = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM stocks")}
    members = theme_members(conn)
    cal = _calendar(conn)
    evs = [dict(r) for r in conn.execute("SELECT * FROM events ORDER BY date")]
    lines = [f"# 테마 급등 분석 보고서", "", f"- 이벤트 기준: 대장주(테마 안 거래대금 1위) 고가가 전일 종가 대비 +{threshold}% 이상, 첫 급등만",
             f"- 이벤트 {len(evs)}개, 테마 {len(members)}개, 거래일 {len(cal)}일 ({cal[0] if cal else '-'} ~ {cal[-1] if cal else '-'})", ""]

    # ------------------------------------------------------------ Q1
    q1_rows, q1_events = [], []
    trig_types, trig_press = Counter(), Counter()
    with_trigger = with_disc = 0
    for e in evs:
        i = ev._bisect_left(cal, e["date"])
        start = cal[max(0, i - 10)]
        end = cal[i + 1] if i + 1 < len(cal) else e["date"]
        news = [dict(r) for r in conn.execute(
            "SELECT DISTINCT n.* FROM news n JOIN news_links l ON l.news_id=n.id "
            "WHERE l.target IN (?,?) AND substr(n.published,1,8) BETWEEN ? AND ? ORDER BY n.published",
            (f"code:{e['code']}", f"theme:{e['theme']}", start, end))]
        discs = [dict(r) for r in conn.execute(
            "SELECT * FROM disclosures WHERE code=? AND rcept_dt BETWEEN ? AND ? ORDER BY rcept_dt",
            (e["code"], start, e["date"]))]
        triggers = []
        had_disc = False
        for n in news:
            pos = position_of(n, e)
            q1_rows.append({"theme": e["theme"], "event_date": e["date"], "leader": names.get(e["code"], e["code"]),
                            "kind": "뉴스", "position": pos, "label": n["label"], "press": n["press"],
                            "time": n["published"], "title": n["title"], "url": n["url"]})
            if pos in TRIGGER_POSITIONS and is_catalyst(n["label"] or ""):
                triggers.append((n["published"], n["label"], n["press"], n["title"]))
        for d in discs:
            pos = "당일(시각 모름)" if d["rcept_dt"] == e["date"] else ("전날" if d["rcept_dt"] == e["prev_date"] else "이전(D-2 이전)")
            q1_rows.append({"theme": e["theme"], "event_date": e["date"], "leader": names.get(e["code"], e["code"]),
                            "kind": "공시", "position": pos, "label": d["label"], "press": "DART",
                            "time": d["rcept_dt"], "title": d["report_nm"], "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={d['rcept_no']}"})
            if d["rcept_dt"] in (e["prev_date"], e["date"]) and is_catalyst(d["label"] or ""):
                had_disc = True
                triggers.append((d["rcept_dt"], d["label"], "DART", d["report_nm"]))
        # 시각을 아는 것을 먼저 본다 (날짜만 있는 공시·기사는 그날의 맨 끝으로)
        triggers.sort(key=lambda t: t[0] if len(t[0]) >= 12 else t[0] + "2359")
        first = triggers[0] if triggers else None
        with_disc += 1 if had_disc else 0
        if first:
            with_trigger += 1
            trig_types[first[1]] += 1
            trig_press[first[2]] += 1
        q1_events.append({"theme": e["theme"], "event_date": e["date"], "leader": names.get(e["code"], e["code"]),
                          "high_pct": e["high_pct"], "close_pct": e["close_pct"], "news_in_window": len(news),
                          "disclosures_in_window": len(discs), "trigger_time": first[0] if first else "",
                          "trigger_type": first[1] if first else "", "trigger_press": first[2] if first else "",
                          "trigger_title": first[3] if first else ""})
    _write(out_dir / "q1_event_news.csv", q1_rows,
           ["theme", "event_date", "leader", "kind", "position", "label", "press", "time", "title", "url"])
    _write(out_dir / "q1_events.csv", q1_events,
           ["theme", "event_date", "leader", "high_pct", "close_pct", "news_in_window", "disclosures_in_window",
            "trigger_time", "trigger_type", "trigger_press", "trigger_title"])

    # 비교군: 같은 유형 뉴스·공시가 난 (종목, 날) 중 실제로 +기준% 간 비율
    daily = load_daily(conn, sorted({c for cs in members.values() for c in cs}))
    dates_of = {c: sorted(rows) for c, rows in daily.items()}

    def hit(code: str, day: str, also_next: bool) -> bool:
        rows = daily.get(code, {})
        days = [day] + ([_next_day(dates_of.get(code, []), day)] if also_next else [])
        for d in days:
            if not d or d not in rows:
                continue
            prev = ev.prev_row(rows, dates_of[code], d)
            if prev and ev.pct(rows[d]["high"], prev["close"]) >= threshold:
                return True
        return False

    seen = set()
    stats = defaultdict(lambda: [0, 0])
    for r in conn.execute("SELECT n.published, n.has_time, n.label, l.target FROM news n JOIN news_links l ON l.news_id=n.id "
                          "WHERE l.target LIKE 'code:%'"):
        if not is_catalyst(r["label"] or ""):
            continue
        code = r["target"][5:]
        day = _effect_day(dates_of.get(code, cal), r["published"], bool(r["has_time"]))
        key = ("뉴스", r["label"], code, day)
        if not day or key in seen:
            continue
        seen.add(key)
        s = stats[("뉴스", r["label"])]
        s[0] += 1
        s[1] += 1 if hit(code, day, not r["has_time"]) else 0
    for r in conn.execute("SELECT code, rcept_dt, label FROM disclosures"):
        if not is_catalyst(r["label"] or ""):
            continue
        day = _effect_day(dates_of.get(r["code"], cal), r["rcept_dt"], False)
        key = ("공시", r["label"], r["code"], day)
        if not day or key in seen:
            continue
        seen.add(key)
        s = stats[("공시", r["label"])]
        s[0] += 1
        s[1] += 1 if hit(r["code"], day, True) else 0
    hit_rows = [{"kind": k[0], "label": k[1], "days": v[0], "hits": v[1], "hit_rate_pct": 100.0 * v[1] / v[0] if v[0] else None}
                for k, v in sorted(stats.items(), key=lambda kv: -kv[1][0])]
    _write(out_dir / "q1_hit_rate.csv", hit_rows, ["kind", "label", "days", "hits", "hit_rate_pct"])

    lines += ["## Q1. 급등 전에 어떤 뉴스가 있었나", "",
              f"- 원인 후보(전날 장 마감 후 ~ 당일 급등 전 뉴스, 전날·당일 공시)가 있었던 이벤트: {with_trigger}/{len(evs)}",
              f"- 그중 공시가 있었던 이벤트: {with_disc}", "", "첫 원인 후보의 유형:", ""]
    lines += [f"- {k}: {v}" for k, v in trig_types.most_common()] or ["- (없음)"]
    lines += ["", "첫 원인 후보를 낸 곳(언론사·DART):", ""]
    lines += [f"- {k or '알 수 없음'}: {v}" for k, v in trig_press.most_common(10)] or ["- (없음)"]
    lines += ["", f"비교군 — 이 유형 뉴스·공시가 난 날 그 종목이 실제로 +{threshold}% 간 비율 (시각 모르는 건 당일·다음날 포함):", "",
              "| 종류 | 유형 | 횟수 | 오른 횟수 | 비율 |", "| --- | --- | --- | --- | --- |"]
    lines += [f"| {r['kind']} | {r['label']} | {r['days']} | {r['hits']} | {_fmt(r['hit_rate_pct'], 1, '%')} |" for r in hit_rows]
    lines += ["", "자세한 목록: q1_events.csv (이벤트별 첫 원인), q1_event_news.csv (기사·공시 전체), q1_hit_rate.csv", ""]

    # ------------------------------------------------------------ Q2
    q2_rows = []
    for e in evs:
        if not e["first_cross"]:
            continue
        lo = e["prev_date"] + CLOSE
        t0_row = conn.execute(
            "SELECT DISTINCT n.published, n.label, n.press, n.title FROM news n JOIN news_links l ON l.news_id=n.id "
            "WHERE l.target IN (?,?) AND n.has_time=1 AND n.published >= ? AND n.published <= ? ORDER BY n.published",
            (f"code:{e['code']}", f"theme:{e['theme']}", lo, e["first_cross"])).fetchall()
        t0 = next((r for r in t0_row if is_catalyst(r["label"] or "")), None)
        case = ev.lag_case(e["date"], t0["published"] if t0 else None, e["first_cross"])
        q2_rows.append({"theme": e["theme"], "event_date": e["date"], "leader": names.get(e["code"], e["code"]),
                        "news_time": t0["published"] if t0 else "", "news_type": t0["label"] if t0 else "",
                        "news_press": t0["press"] if t0 else "", "news_title": t0["title"] if t0 else "",
                        "cross_time": e["first_cross"], "case": case["case"], "lag_min": case["lag_min"]})
    _write(out_dir / "q2_lag.csv", q2_rows,
           ["theme", "event_date", "leader", "news_time", "news_type", "news_press", "news_title", "cross_time", "case", "lag_min"])
    case_names = {"gap_open": "장 시작부터 이미 +기준% (따라 살 기회 거의 없음)", "premarket_news": "장 전 뉴스 → 장중 도달",
                  "intraday_news": "장중 뉴스 → 몇 분 뒤 도달", "price_first": "뉴스보다 가격이 먼저"}
    lines += ["## Q2. 뉴스 후 몇 분 만에 올랐나 (분봉 있는 이벤트만)", "", f"- 분봉 있는 이벤트: {len(q2_rows)}/{len(evs)}", ""]
    by_case = defaultdict(list)
    for r in q2_rows:
        by_case[r["case"]].append(r["lag_min"])
    for case, label in case_names.items():
        lags = by_case.get(case, [])
        lines.append(f"- {label}: {len(lags)}건, 걸린 시간 중앙값 {_fmt(ev.median(lags), 0, '분')}")
    lines += ["", "자세한 목록: q2_lag.csv", ""]
    lines += _entry_section(conn, out_dir, evs, names, members, daily, dates_of, cal, threshold, entry or {})

    # ------------------------------------------------------------ Q3
    q3_rows = []
    for e in evs:
        start = e["prev_date"]
        mentioned = {r["target"][5:] for r in conn.execute(
            "SELECT DISTINCT l2.target FROM news_links l1 JOIN news_links l2 ON l1.news_id=l2.news_id "
            "JOIN news n ON n.id=l1.news_id WHERE l1.target IN (?,?) AND l2.target LIKE 'code:%' "
            "AND substr(n.published,1,8) BETWEEN ? AND ?",
            (f"code:{e['code']}", f"theme:{e['theme']}", start, e["date"]))}
        for code in members.get(e["theme"], []):
            st = ev.follower_stats(daily.get(code, {}), dates_of.get(code, []), e["date"], 5, threshold)
            if not st:
                continue
            row = {"theme": e["theme"], "event_date": e["date"], "leader": names.get(e["code"], e["code"]),
                   "stock": names.get(code, code), "is_leader": code == e["code"], "co_mentioned": code in mentioned}
            row.update(st)
            q3_rows.append(row)
    fields = ["theme", "event_date", "leader", "stock", "is_leader", "co_mentioned", "ret_d0", "high_d0", "value_ratio",
              "first_hit_day"] + [f"hold_{k}" for k in range(1, 6)] + [f"nextopen_{k}" for k in range(1, 6)]
    _write(out_dir / "q3_followers.csv", q3_rows, fields)

    def stat_line(label, rows):
        def m(k):
            v = ev.mean([r.get(k) for r in rows])
            return None if v is None else v - cost_pct
        hits = [r for r in rows if r.get("first_hit_day") not in (None, 0)]
        rate = 100.0 * len(hits) / len(rows) if rows else None
        return f"| {label} | {len(rows)} | {_fmt(m('hold_1'), 2, '%')} | {_fmt(m('hold_3'), 2, '%')} | {_fmt(m('hold_5'), 2, '%')} | {_fmt(rate, 1, '%')} |"

    followers = [r for r in q3_rows if not r["is_leader"]]
    leaders = [r for r in q3_rows if r["is_leader"]]
    lines += ["## Q3. 수혜주는 어떻게 움직였나", "",
              f"이벤트 날 종가에 사서 k거래일 뒤 종가에 판 평균 수익률 (매매 비용 {cost_pct}% 뺀 값, 가정치):", ""]
    lines += [f"| 구분 | 건수 | 1일 | 3일 | 5일 | 5일 안에 +{threshold}% 간 비율 |", "| --- | --- | --- | --- | --- | --- |"]
    lines.append(stat_line("대장주 자신", leaders))
    lines.append(stat_line("수혜주 전체", followers))
    lines.append(stat_line("수혜주 · 같은 기사에 함께 나옴", [r for r in followers if r["co_mentioned"]]))
    lines.append(stat_line("수혜주 · 기사에 함께 안 나옴", [r for r in followers if not r["co_mentioned"]]))
    lines.append(stat_line("수혜주 · 당일 거래대금 평소 2배 이상", [r for r in followers if (r.get("value_ratio") or 0) >= 2]))
    lines.append(stat_line("수혜주 · 당일 거래대금 평소 2배 미만", [r for r in followers if (r.get("value_ratio") or 0) < 2]))
    lines.append(stat_line("수혜주 · 당일 덜 오름(+3% 미만)", [r for r in followers if (r.get("ret_d0") or 0) < 3]))
    lines += ["", "- '5일 안에 +기준% 간 비율' 은 이벤트 다음 날부터 5거래일 안에 하루라도 고가가 전일 대비 +기준% 이상이었던 비율",
              "- 자세한 목록: q3_followers.csv (nextopen_k = 다음 날 시가에 샀을 때)", "",
              "## 주의", "",
              "- 과거 결과가 앞으로도 같다는 보장은 없어요. 건수가 적으면(30건 미만) 우연일 수 있어요.",
              "- 뉴스 유형은 제목 키워드 규칙으로 나눈 것이라 틀린 분류가 섞여 있어요. q1_event_news.csv 로 확인하세요.",
              "- DART 공시는 시각이 없어 '당일(시각 모름)'으로 들어가요.", ""]
    path = out_dir / "summary.md"
    path.write_text("\n".join(lines), encoding="utf-8")
    log(f"보고서: {path}")
    return path
