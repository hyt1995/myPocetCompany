// 시장 현황판 규격: 사이트(marketwatch/server)와 노트북 수집기(marketwatch/collector)가 같이 쓴다.
// 외부 의존 없음 → marketwatch/test 에서 테스트한다. 바꾸면 양쪽이 같이 바뀐다 (같은 파일).
//
// Firestore (접두사 mpc_mw_, 공용 COL 에 넣지 않는다)
//   mpc_mw_latest/coin    코인 최신 (수집기가 씀): 분위기 점수·시세·상위·급등락·김프·뉴스
//   mpc_mw_latest/stock   주식 최신 (수집기가 씀): 분위기 점수·지수·수급·순위·후보·공시·뉴스
//   mpc_mw_latest/brief   AI 분석 최신 (사이트가 씀): 오늘의 테마·후보 이유·주의할 것
//   mpc_mw_snapshots/*    갱신 기록 (가볍게: 점수·후보만). 손실 원인 분석 때 "그때 조사가 뭐라 했는지" 본다
//   mpc_mw_briefs/*       AI 분석 기록
//   mpc_mw_status/collector  수집기 연결 신호(5분마다)·키 상태·마지막 실행
//   mpc_mw_status/request    사이트 [지금 갱신] 버튼 → 수집기가 리스너로 받는다 (폴링 없음)
//   mpc_mw_settings/current  지금 쓰는 조사 설정, mpc_mw_settings/v{n} 버전 기록

export const COLLECTIONS = {
  latest: 'mpc_mw_latest',
  snapshots: 'mpc_mw_snapshots',
  briefs: 'mpc_mw_briefs',
  status: 'mpc_mw_status',
  settings: 'mpc_mw_settings',
};

export const COLLECTOR_ONLINE_MS = 12 * 60_000; // 신호가 이 안에 있으면 '연결됨'
export const KINDS = ['coin', 'stock'];

// 조사 설정 v1. 매매 직원이 손실 원인 분석 후 '시장조사 수정 제안'으로 바꾸고, 사장님이 승인한다.
export const DEFAULT_SETTINGS = {
  coin: {
    topN: 30, // 거래대금 상위 몇 개를 볼지 (바이낸스 USDT 마켓)
    minQuoteVolumeUsdt: 5_000_000, // 이보다 거래대금이 작은 코인은 후보에서 뺀다
    newsKeywords: ['비트코인', '이더리움', '가상자산 규제', '코인 상장', '코인 상장폐지', '거래소 해킹'],
    moverNews: 5, // 급등락 코인 중 뉴스를 찾아볼 개수
  },
  stock: {
    topN: 30, // 거래대금·상승률 순위에서 볼 개수
    newsKeywords: ['코스피', '코스닥', '특징주', '급등주', '외국인 순매수', '상한가'],
    moverNews: 8, // 후보 종목 중 뉴스를 찾아볼 개수
    intradayEveryMin: 10, // 장중(09:10~15:20) 후보·순위·뉴스 빠른 갱신 간격(분). 0 = 끔 (매시 전체 갱신만). AI 안 씀
    flashEveryMin: 3, // 뉴스 속보(08:30~15:10): 속보형 검색어를 몇 분마다 최신순으로 검색할지. 0 = 끔. AI 안 씀 (newsflash.mjs)
  },
  news: {
    perQuery: 8, // 검색어 하나당 기사 수
    bodyFetch: 15, // 본문까지 읽을 기사 수 (갱신 1번에)
  },
  ai: {
    perplexityQueries: 10, // AI 분석 1번에 퍼플렉시티로 깊게 찾을 검색어 수 (5개 = 요청 1번 = $0.005)
  },
  notes: '', // 조사 방향 메모 (AI 분석이 읽는다)
};

const LIMITS = {
  'coin.topN': [10, 60],
  'coin.minQuoteVolumeUsdt': [0, 1_000_000_000],
  'coin.moverNews': [0, 10],
  'stock.topN': [10, 50],
  'stock.moverNews': [0, 12],
  'stock.intradayEveryMin': [0, 60],
  'stock.flashEveryMin': [0, 30],
  'news.perQuery': [1, 20],
  'news.bodyFetch': [0, 30],
  'ai.perplexityQueries': [0, 15],
};
const MAX_KEYWORDS = 15;

// 엄격 검사: 모르는 항목이 있으면 실패 (전략 규칙표와 같은 원칙).
export function cleanSettings(input) {
  const problems = [];
  if (!input || typeof input !== 'object') return { settings: null, problems: ['설정이 비어 있어요.'] };
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const [group, value] of Object.entries(input)) {
    if (group === 'notes') {
      if (typeof value !== 'string') problems.push('notes 는 글이어야 해요.');
      else out.notes = value.slice(0, 1000);
      continue;
    }
    if (!(group in DEFAULT_SETTINGS) || typeof value !== 'object' || !value) {
      problems.push(`모르는 항목: ${group}`);
      continue;
    }
    for (const [key, v] of Object.entries(value)) {
      const path = `${group}.${key}`;
      if (!(key in DEFAULT_SETTINGS[group])) {
        problems.push(`모르는 항목: ${path}`);
        continue;
      }
      if (key === 'newsKeywords') {
        if (!Array.isArray(v)) {
          problems.push(`${path} 는 검색어 목록이어야 해요.`);
          continue;
        }
        const words = [...new Set(v.map((w) => String(w).trim()).filter((w) => w.length >= 2 && w.length <= 30))];
        if (words.length > MAX_KEYWORDS) problems.push(`${path} 는 ${MAX_KEYWORDS}개까지예요.`);
        out[group][key] = words.slice(0, MAX_KEYWORDS);
        continue;
      }
      const n = Number(v);
      const [lo, hi] = LIMITS[path] || [0, Infinity];
      if (!Number.isFinite(n) || n < lo || n > hi) problems.push(`${path} 는 ${lo}~${hi} 사이 숫자여야 해요.`);
      else if (path === 'stock.intradayEveryMin' && n > 0 && n < 5) problems.push(`${path} 는 0(끔) 또는 5~60 이에요.`);
      else out[group][key] = Math.round(n);
    }
  }
  return { settings: problems.length ? null : out, problems };
}

// 두 설정의 차이 (카드에 '바꿀 내용'으로 보여 준다)
export function diffSettings(before, after) {
  const changes = [];
  for (const group of Object.keys(DEFAULT_SETTINGS)) {
    if (group === 'notes') continue;
    for (const key of Object.keys(DEFAULT_SETTINGS[group])) {
      const a = JSON.stringify(before?.[group]?.[key]);
      const b = JSON.stringify(after?.[group]?.[key]);
      if (a !== b) changes.push({ path: `${group}.${key}`, before: before?.[group]?.[key], after: after?.[group]?.[key] });
    }
  }
  if ((before?.notes || '') !== (after?.notes || '')) changes.push({ path: 'notes', before: before?.notes || '', after: after?.notes || '' });
  return changes;
}

// 수집기·조사 프로그램이 할 수 있는 일 (AI 분석과 '시장조사 수정 제안'이 이 범위 안에서만 말한다)
export const CAPABILITIES = `시장 현황판 수집기(노트북 mpc-market)가 할 수 있는 일:
- 코인: 바이낸스 USDT 마켓 24시간 시세(거래대금 상위 N개, 급등·급락), 업비트 원화 마켓 거래대금 상위, 공포탐욕지수(alternative.me),
  코인게코 전체 시가총액 변화·BTC 비중, 김치프리미엄(업비트 BTC 원화 vs 바이낸스 BTC×업비트 USDT 원화). 1시간마다.
- 주식(토스증권 Open API): 코스피·코스닥 지수와 전일 대비, 시장 투자자별(외국인·기관·개인) 순매수 5일, 실시간 거래대금 순위,
  하루 상승률·하락률 순위, 종목 유의사항, 장 운영일. 장 전 08:30, 장중 매시 10분, 장 마감 후 16:00 (평일).
  장중 빠른 갱신(stock.intradayEveryMin, 기본 10분, AI 안 씀): 그 사이에도 지수·수급·순위·후보·유의사항과 후보 종목 뉴스를 다시 받는다
  (공시·KRX 는 매시 전체 갱신 것을 그대로 씀). 후보마다 오늘 처음 후보가 된 시각(firstSeenAt), 기사마다 수집기가 처음 본 시각.
- 공시(DART, 키가 있을 때): 오늘 공시 중 실적·증자·전환사채·거래정지·최대주주 변경 같은 중요 공시, 후보 종목의 오늘 공시.
- KRX(키가 있을 때): 전 거래일 전 종목의 오른 종목 수·내린 종목 수, 거래대금 상위, 상승률 상위.
- 뉴스: 네이버 뉴스 검색(검색어마다 최신 N건) — 설정의 검색어 + 급등 종목·코인 이름. 기사 본문 일부(최대 1,500자) 읽기 (네이버 뉴스 주소 먼저, 실패하면 언론사 원문 주소).
  같은 날 같은 후보는 30분 안에 다시 검색하지 않고, 이미 읽은 본문은 다시 읽지 않는다. 언론사별 본문 읽기 성공·실패(이유)를 하루 단위로 기록.
  코인 영문 뉴스 RSS(CoinDesk, Cointelegraph) 제목.
- 분위기 점수는 프로그램이 계산한다 (AI 아님): 코인 = 공포탐욕·BTC 변화·오른 코인 비율·시총 변화, 주식 = 지수 변화·오른 종목 비율·외국인+기관 순매수.
사이트 AI 분석(하루 3번 + 버튼): 위 자료 + 퍼플렉시티 검색(후보 종목·코인의 오늘 소식 본문)으로 테마·후보 이유·주의할 것을 쓴다.
못 하는 일: 호가창 실시간 감시, 체결 강도, 증권사 리포트 전문, 해외 주식, 유튜브·커뮤니티 글, 텔레그램 채널, 개별 종목 외국인 순매수(아직 안 받음).
바꿀 수 있는 설정: coin.topN, coin.minQuoteVolumeUsdt, coin.newsKeywords, coin.moverNews, stock.topN, stock.newsKeywords, stock.moverNews, stock.intradayEveryMin, stock.flashEveryMin,
news.perQuery, news.bodyFetch, ai.perplexityQueries, notes(조사 방향 메모).`;

export function kstParts(ms = Date.now()) {
  const d = new Date(ms + 9 * 3600_000);
  return {
    date: d.toISOString().slice(0, 10),
    weekday: d.getUTCDay(), // 0 일요일
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}
