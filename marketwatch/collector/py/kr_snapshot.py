"""국내 주식 시장 스냅샷 (노트북 수집기 mpc-market 이 부른다). 표준 라이브러리만, 파이썬 3.8 호환.

day-trader-skill-kr (MIT) 의 krcommon (토스증권 시세 클라이언트, DART, KRX) 을 그대로 가져다 쓴다
(vendor/day_trader_kr). 이 파일은 그 함수들을 불러서 결과를 JSON 한 덩어리로 stdout 에 찍는다.

키가 없으면 그 부분은 null 이고 notes 에 이유를 적는다. 오류가 나도 다른 부분은 계속 받는다.
  TOSS_CLIENT_ID / TOSS_CLIENT_SECRET  토스증권 Open API (시세·순위·지수·투자자별 매매)
  DART_API_KEY                         OpenDART (오늘 공시)
  KRX_API_KEY                          KRX Open API (전 거래일 전 종목: 오른 종목 수·내린 종목 수)

실행: python3 kr_snapshot.py --top 30 --data-dir <캐시 폴더>
     python3 kr_snapshot.py --top 30 --fast   (장중 빠른 갱신: 토스 부분만. 공시·KRX 는 건너뛰고 수집기가 매시 전체 갱신 것을 씀)
"""

import argparse
import datetime
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "day_trader_kr"))

from krcommon import dart, krx, krxdata, toss  # noqa: E402

INDICES = ("KOSPI", "KOSDAQ")


def fnum(x):
    try:
        if x is None or x == "":
            return None
        return float(str(x).replace(",", ""))
    except (TypeError, ValueError):
        return None


def pct(last, base):
    if last is None or not base:
        return None
    return round((last / base - 1.0) * 100.0, 2)


class Out(object):
    def __init__(self):
        self.doc = {"ok": True, "at": krx.iso_kst(krx.kst_now()), "keys": {}, "notes": [], "errors": []}

    def note(self, text):
        self.doc["notes"].append(text)

    def error(self, where, err):
        self.doc["errors"].append({"where": where, "message": str(err)[:300]})


# ---------------------------------------------------------------- 토스증권

def toss_client(out):
    try:
        cred = toss.find_credentials()
    except toss.TossError:
        out.doc["keys"]["toss"] = False
        out.note("토스증권 키(TOSS_CLIENT_ID, TOSS_CLIENT_SECRET)가 없어 주식 시세·순위·지수를 받지 않았어요.")
        return None
    out.doc["keys"]["toss"] = True
    return toss.Client(credentials=cred)


def index_quotes(c):
    rows = []
    for sym in INDICES:
        res = c.get("/api/v1/market-indicators/%s/candles" % sym, {"interval": "1m", "count": 200}, "MARKET_DATA_CHART") or {}
        candles = res.get("candles") or []
        if not candles:
            rows.append({"symbol": sym, "last": None, "prevClose": None, "changePct": None, "date": None})
            continue
        newest = candles[0]
        last = fnum(newest.get("closePrice"))
        ts = krx.parse_iso(newest.get("timestamp"))
        day = ts.date() if ts else None
        prev = None
        if day:
            before = "%sT00:00:00+09:00" % day.isoformat()
            res2 = c.get("/api/v1/market-indicators/%s/candles" % sym, {"interval": "1m", "count": 1, "before": before},
                         "MARKET_DATA_CHART") or {}
            pc = res2.get("candles") or []
            prev = fnum(pc[0].get("closePrice")) if pc else None
        # 오늘 시가 근처 (첫 봉)
        first_today = None
        for cd in candles:
            t = krx.parse_iso(cd.get("timestamp"))
            if t and day and t.date() == day:
                first_today = fnum(cd.get("openPrice"))
        rows.append({"symbol": sym, "last": last, "prevClose": prev, "changePct": pct(last, prev),
                     "open": first_today, "date": day.isoformat() if day else None,
                     "time": krx.hm(ts.time()) if ts else None})
    return rows


def net(block):
    if not isinstance(block, dict):
        return None
    b, s = fnum(block.get("buyAmount")), fnum(block.get("sellAmount"))
    if b is None or s is None:
        return None
    return b - s


def investor_flows(c):
    out = {}
    for sym in INDICES:
        res = c.get("/api/v1/market-indicators/%s/investor-trading" % sym, {"interval": "1d", "count": 5}, "MARKET_DATA") or {}
        recs = res.get("records") or []
        days = []
        for r in recs:
            days.append({"date": r.get("date"), "foreignerNet": net(r.get("foreigner")),
                         "institutionNet": net(r.get("institution")), "individualNet": net(r.get("individual"))})
        out[sym] = days
    return out


def ranking_rows(res, names):
    rows = []
    for it in (res or {}).get("rankings") or []:
        p = it.get("price") or {}
        last, base = fnum(p.get("lastPrice")), fnum(p.get("basePrice"))
        sym = str(it.get("symbol") or "")
        info = names.get(sym) or {}
        rows.append({"rank": it.get("rank"), "symbol": sym, "name": info.get("name"), "market": info.get("market"),
                     "price": last, "changePct": pct(last, base), "tradingAmount": fnum(it.get("tradingAmount")),
                     "volume": fnum(it.get("tradingVolume"))})
    return rows


def rankings(c, top):
    raw = {
        "amount": c.rankings("MARKET_TRADING_AMOUNT", "realtime", min(100, top * 2), True),
        "gainers": c.rankings("TOP_GAINERS", "1d", min(100, top), False),
        "losers": c.rankings("TOP_LOSERS", "1d", min(100, max(10, top // 2)), False),
    }
    syms = []
    for res in raw.values():
        for it in (res or {}).get("rankings") or []:
            s = str(it.get("symbol") or "")
            if s and s not in syms:
                syms.append(s)
    names = {}
    if syms:
        for info in c.stocks(syms):
            names[str(info.get("symbol"))] = {"name": info.get("name"), "market": info.get("market"),
                                              "status": info.get("status")}
    out = {k: ranking_rows(v, names) for k, v in raw.items()}
    out["rankedAt"] = (raw["amount"] or {}).get("rankedAt")
    return out


def warning_text(w):
    if isinstance(w, dict):
        for k in ("name", "type", "warningType", "description"):
            if w.get(k):
                return str(w.get(k))[:60]
        return json.dumps(w, ensure_ascii=False)[:60]
    return str(w)[:60]


def calendar_today(c):
    today = krx.kst_now().date()
    res = c.calendar(today.isoformat())
    cal = krx.Calendar()
    cal.add_response(res, today)
    s = cal.session(today)
    return {"date": today.isoformat(), "open": bool(s), "session": s.to_doc() if s else None,
            "known": cal.known(today)}


# ---------------------------------------------------------------- DART

def dart_part(out, symbols):
    key = dart.api_key()
    out.doc["keys"]["dart"] = bool(key)
    if not key:
        out.note("DART 키(DART_API_KEY)가 없어 오늘 공시를 보지 않았어요.")
        return None
    now = krx.kst_now()
    day = now.date()
    rows = dart.day_list(day, key)
    if not rows and now.hour < 9:
        prev = day - datetime.timedelta(days=1)
        while prev.weekday() >= 5:
            prev -= datetime.timedelta(days=1)
        rows = dart.day_list(prev, key)
        day = prev

    def item(r):
        name = " ".join(str(r.get("report_nm") or "").split())
        return {"rceptNo": r.get("rcept_no"), "corp": r.get("corp_name"), "symbol": (r.get("stock_code") or "").strip() or None,
                "title": name, "flags": [f for f in dart.FLAGS if f in name],
                "url": "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=%s" % r.get("rcept_no")}

    listed = [r for r in rows if (r.get("stock_code") or "").strip()]
    hot = sorted([r for r in listed if dart.flagged(r)], key=lambda r: str(r.get("rcept_no")), reverse=True)
    for_sym = {}
    for s in symbols:
        got = dart.for_symbol(rows, s)
        if got:
            for_sym[s] = [item(r) for r in got[-5:]]
    return {"date": day.isoformat(), "total": len(rows), "listedTotal": len(listed),
            "hot": [item(r) for r in hot[:40]], "forSymbols": for_sym}


# ---------------------------------------------------------------- KRX

def krx_part(out):
    key = krxdata.api_key()
    out.doc["keys"]["krx"] = bool(key)
    if not key:
        out.note("KRX 키(KRX_API_KEY)가 없어 전 거래일 전 종목 통계(오른 종목 수 등)를 보지 않았어요.")
        return None
    now = krx.kst_now()
    d = now.date()
    for _ in range(10):
        if d.weekday() < 5 and krxdata.published(d, now):
            rows = krxdata.day_table(d, key)
            if rows:
                vals = list(rows.values())
                up = len([r for r in vals if (r.get("rate") or 0) > 0])
                down = len([r for r in vals if (r.get("rate") or 0) < 0])
                big = [r for r in vals if (r.get("value") or 0) >= 1e9]

                def slim(r):
                    return {"symbol": r["symbol"], "name": r.get("name"), "market": r.get("market"),
                            "close": r.get("c"), "changePct": r.get("rate"), "value": r.get("value"),
                            "sector": r.get("sect")}

                return {"date": d.isoformat(), "total": len(vals), "up": up, "down": down,
                        "flat": len(vals) - up - down,
                        "topValue": [slim(r) for r in sorted(vals, key=lambda r: -(r.get("value") or 0))[:20]],
                        "topGainers": [slim(r) for r in sorted(big, key=lambda r: -(r.get("rate") or 0))[:20]]}
        d -= datetime.timedelta(days=1)
    out.note("KRX 최근 거래일 자료가 비어 있어요 (이용신청 승인 전일 수 있어요).")
    return None


# ---------------------------------------------------------------- 실행

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", type=int, default=30)
    ap.add_argument("--data-dir", default=os.path.join(HERE, "..", "data"))
    ap.add_argument("--warnings", type=int, default=10, help="유의사항을 볼 후보 수")
    ap.add_argument("--fast", action="store_true", help="장중 빠른 갱신: 공시(DART)·KRX 를 건너뛴다")
    a = ap.parse_args(argv)

    os.makedirs(a.data_dir, exist_ok=True)
    os.chdir(a.data_dir)  # krcommon 캐시(trader-kr/cache/...)가 여기 쌓인다
    out = Out()
    d = out.doc
    d.update({"calendar": None, "indices": None, "investors": None, "rankings": None, "warnings": None,
              "dart": None, "krx": None, "mode": "fast" if a.fast else "full"})

    c = toss_client(out)
    if c is not None:
        for name, fn in (("calendar", calendar_today), ("indices", index_quotes), ("investors", investor_flows)):
            try:
                d[name] = fn(c)
            except Exception as e:  # noqa: BLE001 - 한 부분이 실패해도 나머지는 받는다
                out.error(name, e)
        try:
            d["rankings"] = rankings(c, max(10, min(50, a.top)))
        except Exception as e:  # noqa: BLE001
            out.error("rankings", e)
        if d["rankings"]:
            amount_syms = {r["symbol"] for r in d["rankings"]["amount"][:a.top]}
            cand = [r["symbol"] for r in d["rankings"]["gainers"] if r["symbol"] in amount_syms][:a.warnings]
            warn = {}
            for s in cand:
                try:
                    ws = c.warnings(s)
                    if ws:
                        warn[s] = [warning_text(w) for w in ws][:5]
                except Exception as e:  # noqa: BLE001
                    out.error("warnings:%s" % s, e)
            d["warnings"] = warn

    symbols = []
    if d["rankings"]:
        for k in ("gainers", "amount"):
            for r in d["rankings"][k][:a.top]:
                if r["symbol"] not in symbols:
                    symbols.append(r["symbol"])
    slow = (("dart", lambda: dart_part(out, symbols)), ("krx", lambda: krx_part(out)))
    for name, fn in (() if a.fast else slow):
        try:
            d[name] = fn()
        except Exception as e:  # noqa: BLE001
            out.error(name, e)

    d["ok"] = not d["errors"]
    sys.stdout.write(json.dumps(d, ensure_ascii=False))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
