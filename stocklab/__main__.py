"""테마 급등 연구 도구. 저장소 맨 위 폴더에서 실행한다.

  python3 -m stocklab <명령> [옵션]

처음 한 번:
  init            DB 만들기 + 설정 확인
  stocks          themes.json 의 종목 이름 → 종목코드 (DART)
  backfill        5년치 일봉·공시 → 이벤트 → 최근 1년 이벤트 날 분봉 (오래 걸려요, 중간에 끊겨도 다시 실행하면 이어서)
  bigkinds FILE.. 빅카인즈에서 내려받은 과거 뉴스 엑셀 가져오기
  marketdaily     코스피·코스닥 보통주 전부 5년 일봉 (토스증권 키, 하루봉 과거 시험용. 30분~1시간, 끊기면 다시 하면 이어서)
  marketevents    시장 전체 DART 공시 5년 (주요사항보고서 — 자기주식 취득 결정 등, 하루봉 '공시 다음 날' 조건용. DART 키 없으면 건너뜀)

매일 (장 마감 후, crontab 으로 자동):
  daily           최근 일봉·공시·분봉·네이버 뉴스 → 이벤트 다시 계산 → 보고서

보기:
  report          보고서 다시 만들기 (stocklab/data/report/summary.md) + 직원 규칙 과거 시험
  backtest        직원 규칙 과거 시험만 (stocklab/data/report/strategies.md)
  dailybt [파일]  하루봉 과거 시험 (규칙표 JSON, 없으면 stocklab/specs/daily/*.json 전부 → data/report/dailybt.md)
  status          저장된 데이터 양
"""
from __future__ import annotations

import argparse
import sys

from . import backtest, collect, config, dailybt_run, report
from .db import connect


def _kis():
    from .sources.kis import Kis
    return Kis()


def _entry(args) -> dict:
    """Q2-2 (뉴스를 보고 우리 속도로 샀다면) 옵션."""
    delays = [float(x) if "." in x else int(x) for x in args.delays.split(",") if x.strip()]
    our = args.our_delay
    if our not in delays:
        delays = sorted(delays + [our])
    return {"delays": delays, "our_delay": our, "tp": args.tp, "sl": args.sl, "cost": args.trade_cost}


def cmd_init(args, conn):
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    checks = [
        ("한국투자증권 KIS_APP_KEY/SECRET", bool(config.KIS_APP_KEY and config.KIS_APP_SECRET), f"({config.KIS_ENV})"),
        ("DART_API_KEY", bool(config.DART_API_KEY), ""),
        ("NAVER_CLIENT_ID/SECRET", bool(config.NAVER_CLIENT_ID and config.NAVER_CLIENT_SECRET), f"({config.NAVER_API})"),
        ("themes.json", config.THEMES_PATH.exists(), str(config.THEMES_PATH)),
    ]
    print(f"DB: {config.DB_PATH}")
    for name, ok, note in checks:
        print(f"  {'OK ' if ok else '없음'}  {name} {note}")


def cmd_stocks(args, conn):
    collect.resolve_themes(conn)


def cmd_backfill(args, conn):
    kis = _kis()
    collect.collect_daily(conn, kis, args.years)
    if config.DART_API_KEY:
        collect.collect_disclosures(conn, args.years)
    else:
        collect.log("DART 키가 없어 공시는 건너뜀")
    collect.build_events(conn, args.threshold, args.gap)
    collect.collect_minutes(conn, kis, collect.event_minute_targets(conn, args.minute_days, args.all_members))
    collect.build_events(conn, args.threshold, args.gap)  # 분봉으로 '처음 +기준% 넘은 분' 채우기
    collect.label_unlabeled(conn)
    report.build(conn, config.DATA_DIR / "report", args.threshold, args.cost, _entry(args))
    backtest.build(conn, config.DATA_DIR / "report")


def cmd_daily(args, conn):
    kis = _kis()
    collect.collect_daily(conn, kis, args.years)
    if config.DART_API_KEY:
        collect.collect_disclosures(conn, args.years)
    collect.collect_minutes(conn, kis, collect.recent_minute_targets(conn, 5))
    if config.NAVER_CLIENT_ID:
        collect.collect_naver(conn, args.news)
    collect.label_unlabeled(conn)
    collect.build_events(conn, args.threshold, args.gap)
    report.build(conn, config.DATA_DIR / "report", args.threshold, args.cost, _entry(args))
    backtest.build(conn, config.DATA_DIR / "report")


def cmd_minutes(args, conn):
    collect.collect_minutes(conn, _kis(), collect.event_minute_targets(conn, args.minute_days, args.all_members))
    collect.build_events(conn, args.threshold, args.gap)


def cmd_news(args, conn):
    collect.collect_naver(conn, args.news)
    collect.label_unlabeled(conn)


def cmd_bigkinds(args, conn):
    collect.import_bigkinds(conn, args.files)
    collect.label_unlabeled(conn)


def cmd_events(args, conn):
    collect.build_events(conn, args.threshold, args.gap)


def cmd_report(args, conn):
    collect.label_unlabeled(conn)
    collect.build_events(conn, args.threshold, args.gap)
    report.build(conn, config.DATA_DIR / "report", args.threshold, args.cost, _entry(args))
    backtest.build(conn, config.DATA_DIR / "report")


def cmd_marketdaily(args, conn):
    from .sources.toss import Client
    collect.collect_market_daily(conn, Client(), args.years, limit=args.limit)


def cmd_marketevents(args, conn):
    collect.collect_market_events(conn, args.years, types=tuple(t for t in args.types.split(",") if t))


def cmd_dailybt(args, conn):
    dailybt_run.build(conn, config.DATA_DIR / "report", args.specs)


def cmd_backtest(args, conn):
    backtest.build(conn, config.DATA_DIR / "report")


def cmd_relabel(args, conn):
    collect.relabel_all(conn)


def cmd_status(args, conn):
    for table in ["stocks", "themes", "daily", "minute", "disclosures", "news", "events", "market_stocks", "market_daily"]:
        n = conn.execute(f"SELECT COUNT(*) c FROM {table}").fetchone()["c"]
        print(f"  {table:12s} {n:>10,}")
    for r in conn.execute("SELECT task, at FROM runs ORDER BY task"):
        print(f"  마지막 {r['task']}: {r['at']}")


def main(argv=None):
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--threshold", type=float, default=5.0, help="대장주 급등 기준 %% (기본 5)")
    common.add_argument("--gap", type=int, default=5, help="이 거래일 안에 다시 급등하면 같은 이벤트로 봄 (기본 5)")
    common.add_argument("--years", type=float, default=5, help="일봉·공시 기간(년, 기본 5)")
    common.add_argument("--minute-days", type=int, default=370, help="분봉을 받을 최근 일수 (기본 370, 보관 약 1년)")
    common.add_argument("--all-members", action="store_true", help="이벤트 날 분봉을 테마 전 종목 받기 (오래 걸림)")
    common.add_argument("--news", type=int, default=200, help="네이버 검색어당 최신 기사 수 (최대 1000, 기본 200)")
    common.add_argument("--cost", type=float, default=0.3, help="Q3 수익률에서 뺄 매매 비용 %% (가정, 기본 0.3)")
    common.add_argument("--delays", default="0,5,10,15,30", help="Q2-2 뉴스 → 매수까지 분 목록 (기본 0,5,10,15,30)")
    common.add_argument("--our-delay", type=int, default=15, help="Q2-2 판정에 쓸 우리 속도(분). 장중 뉴스 후보 10분 + 판단 5분 = 15")
    common.add_argument("--tp", type=float, default=4.0, help="Q2-2 목표 이익 %% (기본 4, 주식 단타 직원과 같게)")
    common.add_argument("--sl", type=float, default=2.5, help="Q2-2 손절 %% (기본 2.5)")
    common.add_argument("--trade-cost", type=float, default=0.43, help="Q2-2 사고팔 때 비용 %% (수수료·매도세·모의 체결, 기본 0.43)")
    p = argparse.ArgumentParser(prog="python3 -m stocklab", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd")
    for name in ["init", "stocks", "backfill", "daily", "minutes", "news", "events", "report", "backtest", "relabel", "status"]:
        sub.add_parser(name, parents=[common])
    md = sub.add_parser("marketdaily", parents=[common])
    md.add_argument("--limit", type=int, default=0, help="앞에서 N종목만 (시험용, 기본 전부)")
    me = sub.add_parser("marketevents", parents=[common])
    me.add_argument("--types", default="B", help="DART 공시 종류 (쉼표, 기본 B = 주요사항보고서)")
    db_ = sub.add_parser("dailybt", parents=[common])
    db_.add_argument("specs", nargs="*", help="규칙표 JSON 파일 (없으면 stocklab/specs/daily/*.json 전부)")
    b = sub.add_parser("bigkinds", parents=[common])
    b.add_argument("files", nargs="+")
    args = p.parse_args(argv)
    if not args.cmd:
        p.print_help()
        return 1
    conn = connect(config.DB_PATH)
    try:
        globals()[f"cmd_{args.cmd}"](args, conn)
    except KeyboardInterrupt:
        print("\n중단했어요. 다시 실행하면 이어서 해요.")
        return 130
    except Exception as e:  # 사람이 읽을 수 있게
        print(f"오류: {e}", file=sys.stderr)
        raise
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
