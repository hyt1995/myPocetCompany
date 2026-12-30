// 디지스트 만들기 (순수 함수, Firestore 없음). 노트북 mpc-improve 가 만들어 mpc_imp_digest/latest 에 저장하고,
// 사이트 /api/improve/digest 는 그 문서 1개만 읽어 보여 준다 (토큰 없음, 열 때마다 읽기 1번).
// 넣지 않는 것: 키·비밀값·계좌번호·실계좌 금액. 넣는 것: 모의 성적·안 산 이유·카드·프로그램 상태·오류.

import { CAUSES, KINDS, LOOKBACK_DAYS, STATUS, VERDICT_MIN_DAYS, VERDICT_MIN_TRADES, kstDate } from './protocol.mjs';

const kstTime = (ms) => (ms ? new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '-');
const won = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x).toLocaleString('ko-KR')}원`);
const pct = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);

// 읽어 온 문서들 → 디지스트 자료 (모양은 예전 사이트 buildDigest 와 같다)
export function digestData({ laptop = null, run = null, cards = [], worker = null, collector = null, brief = null, q2 = null, bt = null, dailyBt = null, coinBt = null, coinBtRun = null, coinSurgeRun = null, coinSurgeFetchRun = null, coinPaper = null, coinPaperRun = null, coinCode = null, code = null, now = Date.now() }) {
  return {
    at: now,
    code: { improve: code || null, coin: coinCode || null, stock: worker?.code || null, market: collector?.code || null },
    run,
    laptop: laptopData(laptop, now),
    q2: q2Data(q2),
    bt: btData(bt),
    dailyBt: dailyBtData(dailyBt),
    dailyBtRun: dailyBtRunData(worker?.dailybt),
    coinBt: coinBtData(coinBt),
    coinBtRun: coinBtRunData(coinBtRun),
    coinSurgeRun: coinBtRunData(coinSurgeRun), coinSurgeFetchRun: coinBtRunData(coinSurgeFetchRun),
    coinPaper: coinPaperData(coinPaper),
    coinPaperRun: coinBtRunData(coinPaperRun),
    devApproved: cards.filter((c) => c.kind === 'dev' && c.status === 'approved'),
    open: cards.filter((c) => c.status === 'open'),
    decided: cards.filter((c) => c.status !== 'open').slice(0, 10),
    worker: worker && { online: worker.online, code: worker.code || null, lastSeenAt: worker.lastSeenAt, lastTick: worker.lastTick, session: worker.session, errors: worker.errors },
    collector: collector && {
      online: collector.online,
      code: collector.code || null,
      lastSeenAt: collector.lastSeenAt,
      lastRuns: Object.fromEntries(Object.entries(collector.lastRuns || {}).map(([k, r]) => [k, { at: r.at, ok: r.ok, mode: r.mode || null, errors: (r.errors || []).slice(0, 5) }])),
      newsBody: collector.newsBody || null,
    },
    researchGaps: brief ? { at: brief.at || null, gaps: brief.researchGaps || [] } : null,
  };
}

// 노트북이 잠들었거나 꺼져 있던 때 (mpc-improve 가 1분마다 벽시계로 잼, 지난 3일) + 마지막 평일 장 기록이 있나 (2026-12-28 저녁)
export function laptopData(x, now = Date.now()) {
  if (!x) return null;
  const gaps = (x.gaps || [])
    .filter((g) => g && g.to > g.from && g.to >= now - 3 * 86400_000)
    .map((g) => ({ from: g.from, to: g.to, kind: g.kind === 'off' ? 'off' : 'sleep', min: Math.round((g.to - g.from) / 60_000), market: (g.market || []).slice(0, 5) }))
    .slice(-10);
  const missing = Boolean(x.expectedDay && (!x.latestReviewDay || x.latestReviewDay < x.expectedDay));
  return { gaps, latestReviewDay: x.latestReviewDay || null, expectedDay: x.expectedDay || null, missing };
}

const dur = (min) => (min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`);

// 맨 위 경고 1줄 (마지막 평일 장 기록이 노트북에 없을 때) + 4장 줄들
export function laptopWarning(l) {
  if (!l?.missing) return null;
  const hit = l.gaps.filter((g) => g.market.includes(l.expectedDay));
  const why = hit.length ? `노트북이 그때 ${hit.map((g) => `${kstTime(g.from).slice(5)}~${kstTime(g.to).slice(11)} ${g.kind === 'off' ? '꺼짐' : '잠듦'}`).join(', ')}` : '노트북이 장중에 꺼져/잠들어 있었거나 mpc-stock 이 멈춤';
  return `**⚠ 마지막 평일 장 ${l.expectedDay} 의 장중 기록이 노트북에 없어요** (마지막 기록 ${l.latestReviewDay || '없음'}) — ${why}. 그날 모의매매·15:40 분석이 빠짐 (공휴일이면 무시)`;
}

export function laptopLines(l) {
  if (!l) return [];
  if (!l.gaps.length) return ['- 노트북이 잠들었거나 꺼져 있던 때 (지난 3일, mpc-improve 가 1분마다 잰 것): 없음'];
  return ['- 노트북이 잠들었거나 꺼져 있던 때 (지난 3일, mpc-improve 가 1분마다 잰 것):', ...l.gaps.map((g) => `  - ${kstTime(g.from)} ~ ${kstTime(g.to)} (${g.kind === 'off' ? '꺼짐·재시작' : '잠듦'} ${dur(g.min)})${g.market.length ? ` · 평일 장 시간 겹침 ${g.market.join(', ')}` : ''}`)];
}

// 비밀값이 오류 문구 등에 섞여 들어가지 않게 가린다 (노트북 .env 값 + 흔한 모양)
export function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const v of secrets) if (v && String(v).length >= 8) out = out.split(String(v)).join('***');
  return out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1***')
    .replace(/((?:client_secret|secret|token|apikey|api_key|appkey|password)=)[^&\s"']+/gi, '$1***');
}

// stocklab 보고서의 q2_summary.json (노트북 파일) → 디지스트에 넣을 숫자만 (B·C 묶음, 판정)
export function q2Data(doc) {
  if (!doc || typeof doc !== 'object' || !doc.sets) return null;
  const rows = (k) => (Array.isArray(doc.sets[k]) ? doc.sets[k] : []).map((r) => ({
    delay: r.delay_min, n: r.n || 0, net: r.net_mean ?? null, win: r.win_pct ?? null, preRise: r.pre_rise ?? null,
  }));
  const v = (k) => (doc.verdict?.[k] ? { verdict: String(doc.verdict[k].verdict || ''), why: String(doc.verdict[k].why || '') } : null);
  return {
    madeAt: String(doc.made_at || ''), ourDelay: doc.our_delay, threshold: doc.threshold, laggardMax: doc.laggard_max,
    tp: doc.tp, sl: doc.sl, cost: doc.cost, B: rows('B'), C: rows('C'), verdictB: v('B'), verdictC: v('C'),
  };
}

// stocklab 직원 규칙 과거 시험 (strategies_summary.json) → 디지스트에 넣을 숫자만
export function btData(doc) {
  if (!doc || typeof doc !== 'object' || !doc.strategies || typeof doc.strategies !== 'object') return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    madeAt: String(doc.made_at || ''), minuteDays: num(doc.minute_days), tp: num(doc.tp), sl: num(doc.sl), cost: num(doc.cost),
    rows: Object.entries(doc.strategies).map(([id, s]) => ({
      id, name: String(s?.name || id), days: num(s?.days) ?? 0, n: num(s?.n) ?? 0, win: num(s?.win_pct), net: num(s?.net_mean),
      first: num(s?.first_half), second: num(s?.second_half), dd: num(s?.max_dd),
      verdict: String(s?.verdict?.verdict || ''), why: String(s?.verdict?.why || ''),
    })),
  };
}

// 주식 하루봉 과거 시험 (stocklab/data/report/dailybt_summary.json, 노트북 mpc-stock 이 장 운영일 16:30 뒤 자동 실행, 2026-12-30) → 숫자만
export function dailyBtData(doc) {
  if (!doc || typeof doc !== 'object' || !doc.results || typeof doc.results !== 'object') return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    madeAt: String(doc.made_at || ''), stocks: num(doc.stocks), from: String(doc.from || ''), to: String(doc.to || ''), source: String(doc.source || ''),
    cost: num(doc.cost), nTests: num(doc.n_tests), survivorshipFree: doc.survivorship_free === true,
    rows: Object.entries(doc.results).slice(0, 30).map(([id, r]) => ({
      id, name: String(r?.name || id), kind: String(r?.kind || ''), n: num(r?.n) ?? 0, win: num(r?.win_pct), net: num(r?.net_mean),
      first: num(r?.first_half), second: num(r?.second_half), control: num(r?.control_mean), bearN: num(r?.bear_n), bear: num(r?.bear_mean),
      hold: num(r?.hold_days), moneyX: num(r?.money_x), holdX: num(r?.hold_x), t: num(r?.t), tNeeded: num(r?.t_needed),
      verdict: String(r?.verdict?.verdict || ''), why: String(r?.verdict?.why || '').slice(0, 300),
    })),
  };
}
// mpc-stock 상태 문서의 dailybt 칸 (자동 실행 기록)
export function dailyBtRunData(x) {
  if (!x || typeof x !== 'object') return null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return { running: !!x.running, date: x.date ? String(x.date) : null, tryAt: num(x.tryAt), at: num(x.at), ok: typeof x.ok === 'boolean' ? x.ok : null, sec: num(x.sec), message: x.message ? String(x.message).slice(0, 300) : null, steps: (Array.isArray(x.steps) ? x.steps : []).slice(0, 4).map((s) => ({ name: String(s?.name || ''), ok: !!s?.ok, sec: num(s?.sec) })) };
}

// 코인 규칙표 과거 시험 (cointrade/worker/data/backtest/coin_summary.json, 노트북 mpc-coin) → 디지스트 숫자만
export function coinBtData(doc) {
  const base = btData(doc);
  if (!base || doc.kind !== 'coin') return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const tf = (id) => String(doc.strategies[id]?.timeframe || '');
  return {
    madeAt: base.madeAt, source: String(doc.source || ''), periodDays: typeof doc.period_days === 'number' ? doc.period_days : null,
    coins: Array.isArray(doc.coins) ? doc.coins.map(String).slice(0, 20) : [], cost: base.cost,
    rows: base.rows.map((r) => ({ ...r, timeframe: tf(r.id), group: String(doc.strategies[r.id]?.group || ''), recent: num(doc.strategies[r.id]?.recent_mean), base: num(doc.strategies[r.id]?.base_mean), surge: doc.strategies[r.id]?.kind === 'surge' })),
    surge: surgeBtData(doc.surge),
  };
}

// 급증 전략 과거 시험의 신호 반응 (coin_summary.json 의 surge 칸, cointrade/surgebt.mjs) → 숫자만
export function surgeBtData(s) {
  if (!s || typeof s !== 'object') return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const st = (x) => (x && typeof x === 'object' ? { n: num(x.n) ?? 0, mean: num(x.mean), median: num(x.median), up: num(x.up_pct) } : null);
  const r = s.reaction && typeof s.reaction === 'object' ? s.reaction : {};
  return {
    madeAt: String(s.made_at || ''), days: num(s.days), coinsUsed: num(s.coins_used), coinsTotal: num(s.coins_total), complete: !!s.complete,
    signals: num(s.signals) ?? 0, perDay: num(s.per_day), cost: num(s.cost),
    r30: st(r.r30), r60: st(r.r60), r180: st(r.r180), r360: st(r.r360), hi60: st(r.hi60), lo60: st(r.lo60), slip: st(r.slip),
    hit3N: num(r.hit3_n) ?? 0, hit3Up: num(r.hit3_up_pct), first60: st(r.first_r60), second60: st(r.second_r60),
    byDay: (Array.isArray(r.by_day) ? r.by_day : []).slice(0, 5).map((b) => ({ label: String(b?.label || ''), n: num(b?.n) ?? 0, r60: st(b?.r60), r360: st(b?.r360) })),
    recent: (Array.isArray(s.recent) ? s.recent : []).slice(0, 12).map((x) => ({ coin: String(x?.coin || ''), at: num(x?.at), x: num(x?.x), up: num(x?.up), day: num(x?.day), r60: num(x?.r60), r360: num(x?.r360), hit3: x?.hit3 === 'up' || x?.hit3 === 'down' ? x.hit3 : null })),
  };
}

// 0-3 아래: 급증 신호 뒤 값이 어떻게 됐나 (급증 전략 5개의 근거)
export function surgeBtMarkdown(L, s, run, fetchRun) {
  L.push('', '### 0-3-급증. 거래대금 급증 신호 뒤 값 (업비트 원화 코인 전체 5분봉에서 노트북과 같은 기준으로 다시 찾음, 비용 뺀 값)');
  const line = (r, what) => r && L.push(`- ${what}: 마지막 ${kstTime(r.at)} ${r.ok ? `성공 (${r.sec ?? '-'}초) ${r.message}` : `**실패** — ${r.message || '이유 기록 없음'}`}`);
  line(fetchRun, '5분봉 받기(매일 05:50·켤 때, 처음은 30분쯤)');
  line(run, '계산');
  if (!s) { L.push('- 아직 없음: 이 기능이 머지되고 노트북 관리 [업데이트] 뒤 3분부터 5분봉을 받기 시작해요 (처음 한 번 약 1만 번 요청). 다 받으면 위 표에 급증 전략 5개 줄과 이 칸이 생겨요.'); return; }
  const p = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);
  const st = (x) => (x ? `평균 ${p(x.mean)} · 중앙값 ${p(x.median)} · 오른 비율 ${x.up ?? '-'}% (${x.n})` : '-');
  L.push(`- 계산 ${s.madeAt} · 최근 ${s.days ?? '-'}일 · 코인 ${s.coinsUsed ?? '-'}/${s.coinsTotal ?? '-'}개${s.complete ? '' : ' (아직 다 못 받음)'} · **신호 ${s.signals}번 (하루 ${s.perDay ?? '-'}번)** · 왕복 비용 ${s.cost ?? '-'}%`);
  L.push('- 산 때 = 모의와 같음 (신호 뒤 처음 끝나는 5분봉 → 다음 봉 시가). 그때까지 이미 더 오른 폭(신호 때 값 대비): ' + st(s.slip));
  L.push(`- 산 뒤 팔았다면: 30분 ${st(s.r30)} / **1시간 ${st(s.r60)}** / 3시간 ${st(s.r180)} / 6시간 ${st(s.r360)}`);
  L.push(`- 1시간 안 최고 ${st(s.hi60)} · 최저 ${st(s.lo60)} (비용 전) · 6시간 안에 +3% 가 −3% 보다 먼저 닿은 비율 ${s.hit3Up ?? '-'}% (닿은 ${s.hit3N}번)`);
  L.push(`- 1시간 뒤, 기간 앞 절반 ${st(s.first60)} · 뒤 절반 ${st(s.second60)}`);
  for (const b of s.byDay) L.push(`  - ${b.label}: ${b.n}번 · 1시간 ${st(b.r60)} · 6시간 ${st(b.r360)}`);
  if (s.recent.length) {
    L.push('', '| 최근 신호 | 코인 | 거래대금 배수 | 10분 상승 | 그때 오늘 | 1시간 뒤 | 6시간 뒤 | ±3% 먼저 |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const x of s.recent) L.push(`| ${kstTime(x.at)} | ${x.coin} | ${x.x ?? '-'}배 | ${p(x.up)} | ${p(x.day)} | ${p(x.r60)} | ${p(x.r360)} | ${x.hit3 === 'up' ? '+3%' : x.hit3 === 'down' ? '−3%' : '-'} |`);
  }
  L.push('- 읽는 법: 1시간·6시간 평균이 0 이하면 \'급증을 보고 사는 것\' 자체가 비용을 못 넘는 것 → 급증 전략은 비교용(바로 사기)보다 나은지만 본다. 위 표의 급증 전략 줄은 30일이라 거래 100번 전이면 \'보류\'.');
}

// 코인 과거 시험 자동 실행 상태 (cointrade/worker/data/runs.json) → 시각·성공·한 줄만
export function coinBtRunData(r) {
  if (!r || !Number.isFinite(r.at)) return null;
  return { at: r.at, ok: !!r.ok, sec: Number.isFinite(r.ms) ? Math.round(r.ms / 1000) : null, trigger: String(r.trigger || ''), message: String(r.message || '').slice(0, 300) };
}

// 코인 모의 직원 (cointrade/worker/data/coinpaper/summary.json, 노트북 mpc-coin) → 디지스트 숫자만
export function coinPaperData(doc) {
  if (!doc || typeof doc !== 'object' || doc.kind !== 'coin_paper' || !Array.isArray(doc.members)) return null;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return {
    madeAt: String(doc.made_at || ''), btMadeAt: doc.bt_made_at ? String(doc.bt_made_at) : null, cost: num(doc.cost_pct),
    krwPerTrade: num(doc.krw_per_trade), minTrades: num(doc.min_trades) ?? 20, minDays: num(doc.min_days) ?? 14, note: String(doc.note || ''), problems: (Array.isArray(doc.problems) ? doc.problems : []).map(String).slice(0, 8),
    members: doc.members.slice(0, 60).map((m) => ({
      id: String(m.id || ''), name: String(m.name || m.id || ''), group: String(m.group || ''), endedAt: num(m.ended_at), control: !!m.control, timeframe: String(m.timeframe || ''), version: num(m.version) ?? 1,
      startAt: num(m.start_at), btVerdict: m.bt_verdict ? String(m.bt_verdict) : null,
      n: num(m.n) ?? 0, win: num(m.win_pct), net: num(m.net_mean), first: num(m.first_half), second: num(m.second_half), wonSum: num(m.won_sum), withOpen: num(m.net_with_open), base: num(m.base_mean), dd: num(m.max_dd),
      verdict: String(m.verdict?.label || ''),
      open: (Array.isArray(m.open) ? m.open : []).slice(0, 10).map((o) => ({ coin: String(o.coin || ''), net: num(o.net), entryAt: num(o.entryAt) })),
      missing: (Array.isArray(m.missing) ? m.missing : []).map(String).slice(0, 10),
    })),
  };
}

// 직원별 마지막 장 운영일 거래 수 + 거래 0 이면 가장 많이 막은 이유 1줄 (맨 위 '오늘 거래')
export function todayTrades(run) {
  const list = run?.blockers || [];
  return list.map((b) => {
    const reasons = [...(b.notes || []), ...(b.skipped || [])].sort((x, y) => y.n - x.n);
    const top = reasons[0];
    return {
      name: b.name, day: b.day, ticks: b.ticks || 0, buys: b.buys ?? null,
      why: b.buys === 0 ? (top ? `${top.k} (${top.n}/${b.ticks}번)` : b.ticks ? '막은 이유 기록 없음' : '판단 기록 없음 (켠 뒤 아직 장 운영일 없음)') : null,
    };
  });
}

const pp = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);

// 0-4. 코인 모의 직원 (업비트, 과거 시험 통과 규칙표를 시작 시각 뒤 실제 봉에 — '앞으로 시험')
export function coinPaperMarkdown(L, cp, run) {
  L.push('## 0-4. 코인 모의 직원 (업비트 공개 시세, 주문 없음 · 과거 시험 통과한 것만 삼, 뉴스·급증은 바로)');
  if (run) L.push(`- 자동 실행(노트북 mpc-coin, 15분마다 + 전략이 바뀌면): 마지막 ${kstTime(run.at)} ${run.ok ? `성공 (${run.sec ?? '-'}초)` : `**실패** — ${run.message || '이유 기록 없음'}`}`);
  if (!cp) {
    L.push('- 아직 없음: 노트북 mpc-coin 을 켜면 바로·15분마다 돌려요.', '');
    return;
  }
  if (!cp.members.length) {
    L.push(`- 직원 없음 (${cp.madeAt}): ${cp.note || '과거 시험을 통과한 규칙표가 없어요'}. 새 규칙표가 생기면 그 시각부터 자동으로 모의매매를 시작해요.`, '');
    return;
  }
  const p = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x * 100) / 100}%`);
  L.push(`- 계산 ${cp.madeAt} · 시작 시각 뒤 업비트 봉만 (봉 끝 확인 → 다음 봉 시가, 손절·익절은 봉 저가·고가 = 과거 시험과 같은 계산) · 왕복 비용 ${cp.cost ?? '-'}% · 판정: 거래 ${cp.minTrades}번 또는 시작 뒤 ${cp.minDays}일 → 비용 뺀 평균·앞·뒤 절반 모두 플러스`);
  L.push('', `| 직원 | 봉 | 시작 | 거래 | 승률 | 비용 뺀 거래당 평균 | 보유분 포함 | 아무 때나 샀다면 | 앞 절반 | 뒤 절반 | 합(${Math.round((cp.krwPerTrade || 1_000_000) / 10000)}만 원씩) | 보유 중 | 과거 시험 지금 | 판정 |`, '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const m of [...cp.members].sort((a, b) => Number(Boolean(a.endedAt)) - Number(Boolean(b.endedAt)) || (b.wonSum ?? -Infinity) - (a.wonSum ?? -Infinity))) {
    const open = m.open.length ? m.open.map((o) => `${o.coin.replace('KRW-', '')} ${p(o.net)}`).join(', ') : '-';
    L.push(`| ${m.endedAt ? '(꺼짐) ' : ''}${m.name}${m.version > 1 ? ` v${m.version}` : ''} | ${m.timeframe || '-'} | ${kstTime(m.startAt)} | ${m.n} | ${m.win == null ? '-' : `${Math.round(m.win)}%`} | ${p(m.net)} | ${p(m.withOpen)} | ${p(m.base)} | ${p(m.first)} | ${p(m.second)} | ${won(m.wonSum)} | ${open} | ${m.btVerdict || '-'} | **${m.verdict || '-'}** |`);
  }
  if (cp.note) L.push(`- ${cp.note}`);
  for (const x of cp.problems) L.push(`- 자료 문제: ${x}`);
  const miss = cp.members.filter((m) => m.missing.length && !m.endedAt);
  for (const m of miss) L.push(`- ${m.name}: 이번 계산에서 빠진 코인 ${m.missing.join(', ')} (캔들 받기 실패)`);
  L.push('');
}

// 0-A. 직원별 판정 성적표 (하루 분석 기록의 scoreboard, 2026-12-24 저녁~)
export function scoreboardMarkdown(L, run) {
  L.push(`## 0-A. 직원 판정 성적표 (모의, 지난 ${run?.scoreDays || 14}일, 비용 뺀 값)`);
  const rows = run?.scoreboard;
  if (!Array.isArray(rows)) {
    L.push('- 아직 없음: 다음 장 운영일 15:40 분석(노트북 mpc-improve 업데이트 뒤)부터 보여요.', '');
    return;
  }
  L.push(`- 판정: 거래 ${VERDICT_MIN_TRADES}번 또는 첫 거래 뒤 ${VERDICT_MIN_DAYS}일 중 먼저. 통과 = 거래당 평균·기간 앞 절반·뒤 절반 모두 플러스 + 거래 ${VERDICT_MIN_TRADES}번 이상 (DIRECTIVE §3-4)`);
  L.push('- 거래당 평균 = 모의 체결가(호가 차이 ±0.1%)·수수료·세금을 뺀 수익률 평균. 손익분기 승률 = 이 승률보다 높아야 본전 (이긴·진 거래 평균 크기로 계산)');
  L.push('', '| 직원 | 거래 | 승률 | 손익분기 승률 | 거래당 평균 | 거래당 원 | 앞 절반 | 뒤 절반 | 수수료·세금 합 | 판정 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    L.push(`| ${r.name}${r.active ? '' : ' (꺼짐)'} | ${r.n} | ${r.winRate == null ? '-' : `${r.winRate}%`} | ${r.breakevenWin == null ? '-' : `${r.breakevenWin}%`} | ${pp(r.avgPct)} | ${r.avgWon == null ? '-' : won(r.avgWon)} | ${pp(r.firstPct)}${r.firstN ? ` (${r.firstN})` : ''} | ${pp(r.secondPct)}${r.secondN ? ` (${r.secondN})` : ''} | ${r.costs == null ? '-' : won(r.costs)} | ${r.verdict?.label || '-'} |`);
  }
  L.push('');
}

// 0-B. 뉴스 속보: 첫 보도 후 몇 분 뒤 샀나별 성적
export function newsDelayMarkdown(L, run) {
  L.push('## 0-B. 뉴스 속보 — 첫 보도 후 몇 분 뒤 샀나별 성적 (모의, 비용 뺀 값)');
  const nd = run?.newsDelay;
  if (!nd) {
    L.push('- 아직 없음: 다음 장 운영일 15:40 분석(노트북 mpc-improve 업데이트 뒤)부터 보여요.', '');
    return;
  }
  if (!nd.trades) {
    L.push('- 보도 시각이 기록된 뉴스 속보 거래가 아직 없어요.', '');
    return;
  }
  L.push(`- 뉴스 속보 직원 전부 합계 ${nd.trades}번 (직원마다 손절·조건이 달라 합계는 참고, 직원별 줄을 같이 보세요)`);
  L.push('', '| 보도 후 | 거래 | 승률 | 거래당 평균 | 거래당 원 | 손익 합 |', '| --- | --- | --- | --- | --- | --- |');
  for (const b of nd.all) L.push(`| ${b.label} | ${b.n} | ${b.winRate == null ? '-' : `${b.winRate}%`} | ${pp(b.avgPct)} | ${b.avgWon == null ? '-' : won(b.avgWon)} | ${b.n ? won(b.pnl) : '-'} |`);
  for (const m of nd.byMember) {
    const parts = m.rows.filter((b) => b.n).map((b) => `${b.label} ${b.n}번 ${pp(b.avgPct)}`);
    L.push(`- ${m.name}: ${parts.join(' · ') || '-'}`);
  }
  L.push('');
}

// 0-C. 수혜주 — 오늘 AI 테마 vs 테마 사전 (2026-12-26 저녁~)
export function themeBoardMarkdown(L, run) {
  L.push('## 0-C. 수혜주 — 오늘 AI 테마 vs 테마 사전 (모의, 비용 뺀 값)');
  const tb = run?.themeBoard;
  if (!tb) {
    L.push('- 아직 없음: 다음 장 운영일 15:40 분석(노트북 mpc-improve 업데이트 뒤)부터 보여요.', '');
    return;
  }
  if (!tb.rows?.length) {
    L.push('- 켜진 수혜주 직원이 없어요.', '');
    return;
  }
  L.push('- 같은 사는 조건·팔기에서 \'어느 테마를 보나\'만 다름: 수혜주 A = 오늘 AI 분석 테마 앞 6종목, 테마 사전 = 지난 10일 분석 테마 중 대장이 오른 것부터. 사전 직원은 테마 출처별로 나눠 봄');
  L.push('', '| 직원 | 거래 | 승률 | 거래당 평균 | 앞 절반 | 뒤 절반 | 손익 합 | 오늘 테마 (거래·평균) | 테마 사전 (거래·평균) |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const part = (s) => (s ? (s.n ? `${s.n}번 ${pp(s.avgPct)}` : '0번') : '-');
  for (const r of tb.rows) {
    const a = r.all || {};
    L.push(`| ${r.name} | ${a.n ?? 0} | ${a.winRate == null ? '-' : `${a.winRate}%`} | ${pp(a.avgPct)} | ${pp(a.firstPct)} | ${pp(a.secondPct)} | ${a.n ? won(a.pnl) : '-'} | ${part(r.today)} | ${part(r.fromBook)} |`);
  }
  L.push('');
}

// 0-E. 쌍둥이 vs 원본 — 쌍둥이가 생긴 뒤 같은 기간 (2026-12-28~). 쌍둥이는 원본과 한 가지만 달라서 그 한 가지가 돈을 버는지 보인다
const TWIN_KIND = { nomood: '분위기 조건 뺌', wide: '넓은 손절 -5%/+8%', vwap: 'VWAP 자리 확인', other: '기타' };
export function twinBoardMarkdown(L, run) {
  L.push('## 0-E. 쌍둥이 vs 원본 (쌍둥이가 생긴 뒤 같은 기간, 모의, 비용 뺀 값)');
  const tb = run?.twinBoard;
  if (!tb) {
    L.push('- 아직 없음: 노트북 mpc-improve 업데이트 뒤 다음 장 운영일 15:40 분석부터 보여요.', '');
    return;
  }
  if (!tb.rows?.length) {
    L.push('- 켜진 쌍둥이 직원이 없어요.', '');
    return;
  }
  L.push('- 차이 = 쌍둥이 거래당 평균 − 원본 거래당 평균. 플러스면 바꾼 한 가지가 나은 쪽. 판정은 쌍둥이 거래 20번 또는 2주 (그 전엔 참고)');
  L.push('', '| 쌍둥이 | 바꾼 것 | 쌍둥이 거래 | 쌍둥이 평균 | 쌍둥이 앞/뒤 | 원본 거래 | 원본 평균 | 원본 앞/뒤 | 차이 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of tb.rows) {
    const t = r.twin || {};
    const o = r.source || {};
    L.push(`| ${r.name} | ${TWIN_KIND[r.kind] || r.kind} | ${t.n ?? 0} | ${pp(t.avgPct)} | ${pp(t.firstPct)} / ${pp(t.secondPct)} | ${o.n ?? 0} | ${pp(o.avgPct)} | ${pp(o.firstPct)} / ${pp(o.secondPct)} | ${pp(r.diffPct)} |`);
  }
  L.push('');
}

// 0-D. 대장 +5% → 수혜주 반응 (지시서 #10 3-5, 2026-12-27~). 사지 않아도 기록한 표본 — 직원 거래보다 훨씬 많아 가설을 빨리 본다
export function reactionMarkdown(L, run) {
  const r = run?.reaction;
  L.push(`## 0-D. 대장 +${r?.leaderPct ?? 5}% 닿은 뒤 수혜주 반응 (사지 않아도 기록, 오늘 AI 테마 + 테마 사전 10일)`);
  if (!r) {
    L.push('- 아직 없음: 노트북 mpc-stock·mpc-improve 업데이트 뒤 다음 장 운영일 15:40 분석부터 보여요.', '');
    return;
  }
  if (r.error) {
    L.push(`- 계산 실패: ${r.error}`, '');
    return;
  }
  if (!r.samples) {
    L.push(`- 아직 표본 없음 (기록 ${r.days}일, 대장이 +${r.leaderPct}% 에 닿은 테마 ${r.themeDays}번). 대장이 오른 테마가 없었거나 기록 시작 전이에요.`, '');
    return;
  }
  const R = r.rules || {};
  L.push(`- 기록 ${r.days}일 (${r.firstDay}~${r.lastDay}) · 대장이 닿은 테마 ${r.themeDays}번 · 수혜주 표본 ${r.samples}개 (닿은 판단의 가격 기준, 5분 간격)`);
  L.push('', '| 닿은 뒤 | 수혜주 평균 | 수혜주 중앙값 | 수혜주 오른 비율 | 표본 | 대장 평균 |', '| --- | --- | --- | --- | --- | --- |');
  for (const h of [...(r.horizons || []), r.close].filter(Boolean)) {
    const f = h.follower || {};
    L.push(`| ${h.label} | ${pp(f.avg)} | ${pp(f.med)} | ${f.upRate == null ? '-' : `${f.upRate}%`} | ${f.n ?? 0} | ${pp(h.leader?.avg)} |`);
  }
  L.push('', `- 닿은 뒤 장중 최고 평균 ${pp(r.maxUp?.avg)} · 최저 평균 ${pp(r.maxDown?.avg)} · +${R.takeProfitPct ?? 4}% 이상 간 수혜주 ${r.reachTake == null ? '-' : `${r.reachTake}%`}`);
  const s = r.sim || {};
  const part = (x) => (x?.n ? `${x.n}번 ${pp(x.avgNet)}` : '0번');
  L.push(`- **수혜주 A 식으로 샀다면** (그때 수혜주 ${R.minChangePct}~+${R.maxChangePct}%, ${R.windowStart}~${R.windowEnd}, +${R.takeProfitPct}% / −${R.stopLossPct}% / ${R.closeAt}, 비용 ${r.costPct}% 뺌): ` +
    (s.n ? `${s.n}번 · 승률 ${s.winRate}% · 거래당 평균 ${pp(s.avgNet)} · 앞 절반 ${pp(s.firstNet)} · 뒤 절반 ${pp(s.secondNet)} · 오늘 AI 테마 ${part(r.simToday)} · 테마 사전 ${part(r.simBook)}` : '조건에 맞는 표본 없음'));
  if (r.noBase) L.push(`- 전일 종가를 몰라 '샀다면'에서 뺀 표본 ${r.noBase}개`);
  L.push('- 한계: 5분 간격 가격 → 손절·익절은 닿으면 그 값에서 판 것으로 봄. 직원 실제 거래(0-A·0-C)와 다를 수 있음 (보유 칸·현금·위험 점검 무시)');
  if (r.recent?.length) {
    L.push('', '| 날 | 닿은 시각 | 테마 | 대장(그때) | 수혜주 | 그때 | 30분 뒤 | 장 끝 | A 식 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const x of r.recent) L.push(`| ${x.day.slice(5)} | ${x.at} | ${x.theme}${x.today ? '' : ' (사전)'} | ${x.leader} ${pp(x.lc)} | ${x.name} | ${pp(x.chg0)} | ${pp(x.h30)} | ${pp(x.close)} | ${x.sim == null ? '-' : pp(x.sim)} |`);
  }
  L.push('');
}

// 노트북 프로그램별 켤 때의 코드 버전 (git 커밋 앞 7자리). 기록이 없으면 2026-12-26 이전 코드 → [업데이트] 가 안 들어간 것.
export function codeLine(code) {
  const c = code || {};
  const v = (x) => x || '기록 없음(12/26 이전 코드)';
  return `노트북 코드 (켤 때 git 커밋): mpc-improve ${v(c.improve)} · mpc-stock ${v(c.stock)} · mpc-market ${v(c.market)} · mpc-coin ${c.coin || '기록 없음(아직 안 켬)'} — GitHub main 맨 위 커밋과 다르면 노트북 관리 [업데이트] 가 아직 안 들어간 것`;
}

export function digestMarkdown(d) {
  const L = [];
  L.push(`# 투자운영 디지스트`, '', `요약 만든 시각: ${kstTime(d.at)} (한국 시간) · 개선 분석: ${d.run ? `${d.run.day} ${kstTime(d.run.at)}` : '아직 없음'}`, '');
  L.push(codeLine(d.code), '');
  const lw = laptopWarning(d.laptop);
  if (lw) L.push(lw, '');
  const tt = todayTrades(d.run);
  L.push(`## 0. 오늘 직원별 거래 (모의${tt[0]?.day ? `, ${tt[0].day}` : ''})`);
  if (!tt.length) L.push('- 아직 하루 기록이 없어요.');
  for (const t of tt) L.push(`- ${t.name}: 매수 ${t.buys ?? '-'}번 · 판단 ${t.ticks}번${t.why ? ` — 거래 0, 가장 많이 막은 이유: ${t.why}` : ''}`);
  L.push('');
  scoreboardMarkdown(L, d.run);
  newsDelayMarkdown(L, d.run);
  themeBoardMarkdown(L, d.run);
  reactionMarkdown(L, d.run);
  twinBoardMarkdown(L, d.run);

  const q = d.q2;
  L.push('## 0-1. 대장주 급등 → 같은 테마 덜 오른 종목 (stocklab Q2-2 C 묶음, 과거 분봉)');
  if (!q) L.push('- 아직 없음: 노트북에서 `python3 -m stocklab report` 를 돌리면 `stocklab/data/report/q2_summary.json` 이 생기고, 다음 디지스트부터 보여요.');
  else {
    L.push(`- 보고서 ${q.madeAt} · 대장 +${q.threshold}% 도달 뒤 같은 테마 +${q.laggardMax}% 미만 종목을 샀다면 · 목표 +${q.tp}% / 손절 −${q.sl}% / 비용 ${q.cost}%`);
    L.push(`- 판정 (지연 ${q.ourDelay}분): C **${q.verdictC?.verdict || '-'}** — ${q.verdictC?.why || '-'} · 참고 B(뉴스 난 모든 날) **${q.verdictB?.verdict || '-'}**`);
    L.push('', '| 지연 | C 건수 | C 평균 순수익 | C 승률 | B 건수 | B 평균 순수익 |', '| --- | --- | --- | --- | --- | --- |');
    for (const c of q.C) {
      const b = q.B.find((x) => x.delay === c.delay) || {};
      L.push(`| ${c.delay}분 | ${c.n} | ${c.net == null ? '-' : `${c.net}%`} | ${c.win == null ? '-' : `${c.win}%`} | ${b.n ?? 0} | ${b.net == null ? '-' : `${b.net}%`} |`);
    }
  }
  L.push('');

  const bt = d.bt;
  L.push('## 0-2. 직원 규칙 과거 시험 (stocklab 분봉, 같은 팔기·비용)');
  if (!bt) L.push('- 아직 없음: 노트북에서 `python3 -m stocklab backtest` (또는 report·daily) 를 돌리면 `stocklab/data/report/strategies_summary.json` 이 생기고, 다음 디지스트부터 보여요.');
  else {
    const p = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x * 100) / 100}%`);
    L.push(`- 시험 ${bt.madeAt} · 분봉 있는 날 ${bt.minuteDays ?? '-'}일 · +${bt.tp}% / -${bt.sl}% / 15:10 · 비용 ${bt.cost}% · 판정: 거래 100번 이상 + 평균·앞·뒤 절반 모두 플러스`);
    L.push('', '| 직원 | 시험한 날 | 거래 | 승률 | 비용 뺀 평균 | 앞 절반 | 뒤 절반 | 판정 |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const r of bt.rows) L.push(`| ${r.name} | ${r.days} | ${r.n} | ${r.win == null ? '-' : `${Math.round(r.win)}%`} | ${p(r.net)} | ${p(r.first)} | ${p(r.second)} | **${r.verdict || '-'}** ${r.why} |`);
  }
  L.push('');

  dailyBtMarkdown(L, d.dailyBt, d.dailyBtRun);

  const cb = d.coinBt;
  L.push('## 0-3. 코인 전략 과거 시험 (업비트 공개 캔들, 통과해야 0-4 모의에서 삼)');
  const cr = d.coinBtRun;
  if (cr) L.push(`- 자동 실행(노트북 mpc-coin, 매일 05:20 + 전략이 바뀌면): 마지막 ${kstTime(cr.at)} ${cr.ok ? `성공 (${cr.sec ?? '-'}초)` : `**실패** — ${cr.message || '이유 기록 없음'}`}`);
  if (!cb) L.push(cr && !cr.ok ? '- 아직 결과 없음 (위 실패 이유 확인, 6시간 뒤 다시 시도). 직접 돌리려면 노트북에서 `cd cointrade/worker && npm run backtest`.' : '- 아직 없음: 노트북 mpc-coin 을 켜면 바로·매일 05:20 자동으로 돌려요 (직접: `cd cointrade/worker && npm run backtest`). 결과는 다음 디지스트부터 보여요.');
  else {
    const p = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x * 100) / 100}%`);
    L.push(`- 시험 ${cb.madeAt} · ${cb.source || '업비트'} 최대 ${cb.periodDays ?? '-'}일 · 코인 ${cb.coins.length}개 · 왕복 비용 ${cb.cost ?? '-'}% · 판정: 거래 100번 이상 + 평균·앞·뒤 절반 모두 플러스 + '아무 때나'·'그냥 보유'보다 나음 → 통과한 것만 코인 모의 직원(0-4)이 삼 · 생존 편향: 상장 폐지된 코인이 빠져 실제보다 좋게 나옴`);
    L.push("- '아무 때나 샀다면' = 조건 없이 사고 손절·익절·평균 보유시간은 같게 한 대조군. 통과여도 이보다 낮으면 사는 조건이 값을 못 한 것. '최근 1년'이 마이너스면 요즘 장에는 안 맞는 것");
    L.push('', '| 규칙표 | 봉 | 시험한 날 | 거래 | 승률 | 비용 뺀 평균 | 아무 때나 샀다면 | 최근 1년 | 앞 절반 | 뒤 절반 | 최대 낙폭 | 판정 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const r of cb.rows) L.push(`| ${r.name}${r.surge ? ' (급증 재구성)' : ''} | ${r.timeframe || '-'} | ${r.days} | ${r.n} | ${r.win == null ? '-' : `${Math.round(r.win)}%`} | ${p(r.net)} | ${p(r.base)} | ${p(r.recent)} | ${p(r.first)} | ${p(r.second)} | ${r.dd == null ? '-' : `${r.dd}%p`} | **${r.verdict || '-'}** ${r.why} |`);
  }
  surgeBtMarkdown(L, cb?.surge || null, d.coinSurgeRun, d.coinSurgeFetchRun);
  L.push('');

  coinPaperMarkdown(L, d.coinPaper, d.coinPaperRun);

  L.push('## 1. 승인된 개발 필요 카드 (다음 개발 세션이 만든다)');
  if (!d.devApproved.length) L.push('- 없음');
  for (const c of d.devApproved) {
    L.push(`- [${c.key}] ${c.title} (승인 ${kstTime(c.decidedAt)}, 카드 ${c.id})`, `  - 문제: ${c.problem}`);
    for (const x of c.change || []) L.push(`  - ${x.label}: ${x.to}`);
    if (c.note) L.push(`  - 사장님 메모: ${c.note}`);
  }
  L.push('');

  const r = d.run;
  L.push(`## 2. 주식 직원 성과·반복 손실 원인 (지난 ${LOOKBACK_DAYS}일, 모의)`);
  if (!r) L.push('- 아직 분석 기록이 없어요 (노트북 mpc-improve 가 장 운영일 15:40 에 계산, 또는 /improve [지금 분석]).');
  else {
    L.push(`분석 ${r.day} (${kstTime(r.at)}, ${r.trigger}) · 지난 ${LOOKBACK_DAYS}일 거래 ${r.tradesWeek}번`, '');
    L.push('| 직원 | 켜짐 | 규칙표 | 거래 | 승률 | 손익 | 전체 수익률 | 반복 원인 |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const m of r.members) {
      L.push(`| ${m.name} | ${m.active ? 'O' : '-'} | v${m.rulesVersion} | ${m.trades} | ${m.winRate == null ? '-' : `${m.winRate}%`} | ${won(m.pnl)} | ${pct(m.returnPct)} | ${m.repeated.map((k) => CAUSES[k]?.label || k).join(', ') || '-'} |`);
    }
    for (const m of r.members.filter((x) => x.causes.length)) {
      L.push('', `- ${m.name} 손실 원인: ${m.causes.map((c) => `${c.label} ${c.count}번(${won(c.pnl)})`).join(' · ')}`);
      if (m.worst) L.push(`  - 가장 큰 손실: ${m.worst.name} ${won(m.worst.pnl)} (${m.worst.pnlPct}%, ${m.worst.reason})`);
    }
    const rp = r.members.filter((m) => m.replay);
    L.push('', `### 장중 기록으로 다시 돌려 보기·놓친 기회 (기록 ${r.replayDays?.length || 0}일${r.replayDays?.length ? `: ${r.replayDays[0]}~${r.replayDays.at(-1)}` : ''})`);
    if (!rp.length) L.push('- 아직 장중 기록이 없어요 (노트북 mpc-stock 업데이트 뒤 장 운영일부터 쌓임).');
    for (const m of rp) {
      const x = m.replay;
      const f = x.fidelity ? ` · 실제와 산 종목 ${x.fidelity.pct}% 일치(${x.fidelity.days}일)` : '';
      L.push(`- ${m.name}: 지금 규칙표로 다시 돌리면 거래 ${x.trades}번 ${won(x.pnl)} (승률 ${x.winRate ?? '-'}%)${f}`);
      const ms = x.missed;
      if (ms?.looked) {
        L.push(`  - 놓친 기회: 살펴보고 안 산 ${ms.looked}개 중 +${ms.target}% 이상 오른 것 ${ms.missed}개${ms.byReason.length ? ` — 이유: ${ms.byReason.map((b) => `${b.reason} ${b.missed}/${b.looked}`).join(' · ')}` : ''}`);
        for (const t of ms.top.slice(0, 3)) L.push(`    - ${t.day} ${t.name}(${t.symbol}) 최고 +${t.maxUpPct}% · 마감 ${pct(t.closePct)} · ${t.reason}`);
      }
    }
    if (r.blockers?.length) {
      L.push('', '### 마지막 장 운영일에 못 산·안 산 이유 (판단 횟수)');
      for (const b of r.blockers) {
        const all = [...b.notes, ...b.skipped].map((x) => `${x.k} ${x.n}`).join(' · ');
        L.push(`- ${b.name} (${b.day}, 판단 ${b.ticks}번): ${all || '-'}`);
      }
    }
  }
  L.push('');

  L.push('## 3. 제안 카드');
  L.push(`- 결정 기다림 ${d.open.length}장${d.open.length ? `: ${d.open.map((c) => `[${KINDS[c.kind]}] ${c.title}`).join(' / ')}` : ''}`);
  for (const c of d.decided) L.push(`- ${STATUS[c.status] || c.status}: [${KINDS[c.kind]}] ${c.title}${c.error ? ` — ${c.error}` : ''}`);
  L.push('');

  L.push('## 4. 노트북 프로그램');
  const w = d.worker;
  if (w) {
    const lt = w.lastTick || {};
    L.push(`- mpc-stock: ${w.online ? '연결됨' : '연결 안 됨'} · 마지막 신호 ${kstTime(w.lastSeenAt)} · 마지막 판단 ${kstTime(lt.at)}${lt.error ? ` · 판단 오류: ${lt.error}` : ''}${lt.note ? ` · ${lt.note}` : ''}`);
    for (const e of w.errors || []) L.push(`  - 오류 ${kstTime(e.at)} ${e.where}: ${e.message}`);
  } else L.push('- mpc-stock: 상태 문서 없음 (설치 전?)');
  const c = d.collector;
  if (c) {
    L.push(`- mpc-market: ${c.online ? '연결됨' : '연결 안 됨'} · 마지막 신호 ${kstTime(c.lastSeenAt)}`);
    for (const [k, x] of Object.entries(c.lastRuns || {})) {
      L.push(`  - ${k} 마지막 수집 ${kstTime(x.at)}${x.mode === 'fast' ? ' (장중 빠른 갱신)' : ''} ${x.ok ? '정상' : '오류 있음'}`);
      for (const e of x.errors || []) L.push(`    - ${e.where || ''}: ${e.message || e}`);
    }
    for (const [k, b] of Object.entries(c.newsBody || {})) {
      if (!b?.tried) continue;
      const fails = (b.hosts || []).filter((h) => h.fail > 0).slice(0, 6);
      L.push(`  - ${k} 뉴스 본문 읽기 ${b.date}: ${b.ok}/${b.tried} 성공${fails.length ? ` · 실패 많은 언론사: ${fails.map((h) => `${h.host} ${h.fail}/${h.tried}(${Object.keys(h.reasons || {}).join('·')})`).join(', ')}` : ''}`);
    }
  } else L.push('- mpc-market: 상태 문서 없음');
  L.push(...laptopLines(d.laptop));
  L.push('');

  L.push('## 5. AI 분석이 부족하다고 한 점 (research_gaps, 최신 분석)');
  const g = d.researchGaps;
  if (!g?.gaps?.length) L.push('- 없음');
  else {
    L.push(`(${kstTime(g.at)}${g.at && kstDate(g.at) !== kstDate(d.at) ? ', 오늘 것 아님' : ''})`);
    for (const x of g.gaps) L.push(`- ${x}`);
  }
  L.push('');
  return L.join('\n');
}

// 사이트 /api/improve/digest 응답. read = 저장된 디지스트 문서 1개를 읽는 함수 (사이트는 Firestore getDoc 1번, 테스트는 가짜)
export async function serveDigest(url, read) {
  const d = await read();
  const json = url.searchParams.get('format') === 'json';
  const headers = { 'cache-control': 'no-store' };
  if (!d) {
    const msg = '아직 디지스트가 없어요. 노트북 mpc-improve 가 켜져 있으면 장 운영일 15:40 (또는 /improve [지금 분석]) 뒤에 생겨요.';
    return json ? Response.json({ error: msg }, { status: 404, headers }) : new Response(`# 투자운영 디지스트\n\n${msg}\n`, { status: 404, headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' } });
  }
  if (json) return Response.json({ madeAt: d.at, madeAtKst: kstTime(d.at), ...(d.data || {}) }, { headers });
  return new Response(d.markdown || '', { headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' } });
}

// 0-2-하루봉. 주식 하루봉 과거 시험 (stocklab dailybt, 노트북 mpc-stock 자동 실행)
export function dailyBtMarkdown(L, db, run) {
  L.push('## 0-2-하루봉. 주식 하루봉 과거 시험 (전 종목 일봉, 통과해야 모의 스윙·단타 직원으로 채용)');
  const t = (ms) => (ms ? kstTime(ms) : '-');
  if (run) {
    const steps = run.steps.map((s) => `${s.name} ${s.ok ? '✓' : '✗'}${s.sec != null ? ` ${s.sec}초` : ''}`).join(' → ');
    if (run.running) L.push(`- 자동 실행(노트북 mpc-stock, 장 운영일 16:30 뒤 하루 한 번): **지금 도는 중** (시작 ${t(run.tryAt)})`);
    else L.push(`- 자동 실행(노트북 mpc-stock, 장 운영일 16:30 뒤 하루 한 번): 마지막 ${t(run.at || run.tryAt)} ${run.ok ? '성공' : run.ok === false ? `**실패** — ${run.message || '이유 기록 없음'} (3시간 뒤 다시)` : '-'}${steps ? ` · ${steps}` : ''}`);
  } else L.push('- 자동 실행 기록 없음 (mpc-stock 이 이 기능 전 코드면 노트북 관리 [업데이트] 필요)');
  if (!db) {
    L.push('- 아직 결과 없음: 장 운영일 16:30 뒤 자동으로 돌아요 (처음 한 번은 전 종목 5년 일봉 받기라 30분~1시간).');
    L.push('');
    return;
  }
  const p = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x * 100) / 100}%`);
  L.push(`- 시험 ${db.madeAt} · 종목 ${db.stocks ?? '-'}개 (${db.source === 'market_daily' ? '코스피·코스닥 보통주 전부' : '테마 종목만'}) · ${db.from}~${db.to} · 비용 ${db.cost ?? '-'}% · 지금까지 시험한 규칙표 ${db.nTests ?? '-'}개`);
  L.push(`- 판정: 거래 100번+ · 평균·앞·뒤 절반 > 0 · 대조군(아무 날이나)보다 나음 · 그냥 보유보다 돈이 더 불어남 · 운 보정 t${db.survivorshipFree ? '' : ' · ⚠ 상장 폐지 종목 빠짐 → 실제보다 좋게 나올 수 있음'}`);
  L.push('', '| 규칙표 | 거래 | 승률 | 비용 뺀 평균 | 앞 | 뒤 | 대조군 | 하락장 (거래·평균) | 보유일 | 돈 배수 vs 그냥 보유 | t / 기준 | 판정 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of db.rows) {
    L.push(`| ${r.name} | ${r.n} | ${r.win == null ? '-' : `${Math.round(r.win)}%`} | ${p(r.net)} | ${p(r.first)} | ${p(r.second)} | ${p(r.control)} | ${r.bearN ?? '-'} · ${p(r.bear)} | ${r.hold == null ? '-' : `${Math.round(r.hold * 10) / 10}일`} | ${r.moneyX == null ? '-' : `${r.moneyX}배`} vs ${r.holdX == null ? '-' : `${r.holdX}배`} | ${r.t == null ? '-' : r.t} / ${r.tNeeded ?? '-'} | **${r.verdict || '-'}** ${r.why} |`);
  }
  L.push('');
}
