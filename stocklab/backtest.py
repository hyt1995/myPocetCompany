"""주식 매매 직원 규칙 과거 시험 보고서 (python3 -m stocklab backtest, report·daily 끝에도 자동).

결과: stocklab/data/report/strategies.md (사람용), strategies_trades.csv (거래 한 줄씩), strategies_summary.json (디지스트용 숫자만).
"""
from __future__ import annotations

import csv
import datetime
import json
import sqlite3
from pathlib import Path

from . import strategies as st
from .collect import load_daily, load_minutes, log, theme_members


def build(conn: sqlite3.Connection, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    names = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM stocks")}
    members = theme_members(conn)
    codes = sorted({c for cs in members.values() for c in cs})
    if not codes:
        log("과거 시험: themes.json 종목이 없어요")
        return {}
    daily = load_daily(conn, codes)
    have = set()
    for r in conn.execute("SELECT DISTINCT code, substr(ts,1,8) AS d FROM minute"):
        have.add((r["code"], r["d"]))
    cache = {}

    def minutes_of(code, day):
        k = (code, day)
        if k not in cache:
            if len(cache) > 400:
                cache.clear()
            cache[k] = load_minutes(conn, code, day)
        return cache[k]

    res = st.run(members, daily, minutes_of, lambda c, d: (c, d) in have)
    rows, summary = [], {}
    for s in st.STRATEGIES:
        r = res[s["id"]]
        sm = st.summarize(r["trades"])
        v = st.verdict(sm)
        stops = [t for t in r["trades"] if str(t["exit_reason"]).startswith("손절")]
        # 손절된 거래 중 그날 안에 산 값 위로 +목표 만큼 다시 올라간 비율은 모른다(손절 뒤 분봉을 따라가지 않음) → 대신 '산 뒤 최대 하락'(mae) 중앙값을 남긴다
        maes = sorted(t["mae_pct"] for t in r["trades"] if t.get("mae_pct") is not None)
        summary[s["id"]] = {"name": s["name"], "days": r["days"], "tp": s.get("tp", st.TP), "sl": s.get("sl", st.SL),
                            "stops": len(stops), "mae_median": round(maes[len(maes) // 2], 2) if maes else None,
                            **{k: (round(x, 3) if isinstance(x, float) else x) for k, x in sm.items()}, "verdict": v}
        for t in r["trades"]:
            rows.append({"strategy": s["name"], "date": t["date"], "theme": t["theme"], "name": names.get(t["code"], t["code"]),
                         "leader": names.get(t["leader"], t["leader"]), "leader_chg": t["leader_chg"], "chg_at_signal": t["chg_at_signal"],
                         "volume_x": t["volume_x"], "entry_ts": t["entry_ts"], "exit_ts": t["exit_ts"], "exit_reason": t["exit_reason"],
                         "net_pct": round(t["net_pct"], 2), "mfe_pct": round(t["mfe_pct"], 2), "mae_pct": round(t["mae_pct"], 2)})
    with (out_dir / "strategies_trades.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ["strategy"])
        w.writeheader()
        w.writerows(rows)
    doc = {"made_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "tp": st.TP, "sl": st.SL, "cost": st.COST,
           "minute_days": len({d for _, d in have}), "strategies": summary}
    with (out_dir / "strategies_summary.json").open("w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    fmt = lambda x, s="%": "-" if x is None else ("%+.2f%s" % (x, s))  # noqa: E731
    L = ["# 주식 직원 규칙 과거 시험 (stocklab 분봉)", "",
         "- 만든 시각 %s · 분봉 있는 날 %d일 · 팔기 +%.0f%% / -%.1f%% / 15:10 (넓은 손절 쌍둥이는 +8%% / -5%%) · 비용 %.2f%% (실제 모의 직원과 같음)" % (doc["made_at"], doc["minute_days"], st.TP, st.SL, st.COST),
         "- 대장 = 전 거래일 거래대금 1위 (장 전에 알 수 있는 값), 판단 5분마다, 산 값 = 다음 분봉 시가. 판정: 거래 100번 이상 + 평균·앞·뒤 절반 모두 > 0.", "",
         "| 직원 | 시험한 날 | 거래 | 승률 | 비용 뺀 평균 | 앞 절반 | 뒤 절반 | 최대 낙폭(합) | 손절 비율 | 산 뒤 최대 하락(중앙) | 판정 |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for s in st.STRATEGIES:
        x = summary[s["id"]]
        L.append("| %s | %d | %d | %s | %s | %s | %s | %s | %s | %s | **%s** — %s |" % (
            s["name"], x["days"], x["n"], "-" if x["win_pct"] is None else "%.0f%%" % x["win_pct"], fmt(x["net_mean"]),
            fmt(x["first_half"]), fmt(x["second_half"]), fmt(x["max_dd"]),
            "-" if not x["n"] else "%.0f%%" % (100.0 * x["stops"] / x["n"]), fmt(x["mae_median"]), x["verdict"]["verdict"], x["verdict"]["why"]))
    L += ["", "## 한계", "- 분봉은 stocklab 이 받아 둔 날만 (급등 이벤트 날 + 최근 매일 수집). 수혜주는 그날 수혜주 분봉도 있어야 해서 `python3 -m stocklab minutes --all-members` 를 돌리면 건수가 늘어요.",
          "- 테마 구성은 지금 themes.json. 외국인·기관 수급·뉴스 속보·AI 분석 조건은 과거 자료가 없어 빠졌어요 (뉴스는 summary.md 의 Q2-2).",
          "- 한 분봉에서 목표·손절이 같이 닿으면 손절로 봐요 (보수적)."]
    (out_dir / "strategies.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    log("과거 시험: " + ", ".join("%s %d건" % (s["name"], summary[s["id"]]["n"]) for s in st.STRATEGIES))
    return doc
