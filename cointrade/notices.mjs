// 거래소 경고: 업비트 유의종목(공식 API market_event.warning)과 바이낸스 상장폐지 공지. 순수 로직.
// 경고 중인 코인은 모든 모의 전략이 다음 봉에 팔고, 풀릴 때까지 새로 사지 않는다 (backtest.mjs simulate 의 blocks).

const DAY = 86400e3;
export const UPBIT_URL = 'https://api.upbit.com/v1/market/all?is_details=true';
export const BINANCE_URL = 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=161&pageNo=1&pageSize=20'; // 공지 화면이 쓰는 주소 (공식 API 아님: 막히면 업비트만으로)
const DELIST_BLOCK_MS = 60 * DAY;
const DELIST_LOOKBACK_MS = 7 * DAY;

// → { coins: 원화 마켓 전체, warned: 유의종목 }
export function parseUpbit(list) {
  const krw = (Array.isArray(list) ? list : []).filter((m) => /^KRW-/.test(m?.market));
  if (!krw.length || !krw.some((m) => typeof m.market_event?.warning === 'boolean')) throw new Error('응답 형식이 달라요');
  const name = (m) => m.market.slice(4);
  return { coins: krw.map(name), warned: krw.filter((m) => m.market_event?.warning === true).map(name) };
}

// 제목 "Binance Will Delist A, B, C on 2026-01-02" 만. 거래쌍만 빼는 공지는 코인 상장폐지가 아니다
export function delistCoins(title) {
  const m = /^Binance Will Delist (.+?) on \d{4}-\d{2}-\d{2}/i.exec(String(title || '').trim());
  return m ? m[1].split(/,|&|\band\b/i).map((s) => s.trim()).filter((s) => /^[A-Z0-9]{1,15}$/.test(s)) : [];
}
export function parseBinance(json) {
  const list = [...(json?.data?.catalogs || []).flatMap((c) => c?.articles || []), ...(json?.data?.articles || [])];
  if (!list.length) throw new Error('응답 형식이 달라요');
  return list.map((a) => ({ title: String(a.title || ''), at: Number(a.releaseDate) || 0, url: `https://www.binance.com/en/support/announcement/${encodeURIComponent(a.code || '')}` })).filter((a) => a.at && delistCoins(a.title).length);
}

// 기록(뉴스 기록 파일)에 합치기. blocks: [{ coin, from, to(null = 아직), why }]. 새 경고는 악재 기사로도 남긴다.
export function addNotices(log, { upbit = null, binance = null }, now) {
  const blocks = (log.blocks || []).map((b) => ({ ...b })).filter((b) => b.to == null || now - b.to < 60 * DAY);
  const fresh = [];
  const signal = (coin, title, source, url) => fresh.push({ at: now, coin, good: false, title, source, url, lagMin: 0 });
  const krw = upbit?.coins || log.krw || null;
  if (upbit) {
    const first = !log.krw;
    for (const b of blocks) if (b.why === 'upbit' && b.to == null && !upbit.warned.includes(b.coin)) b.to = now;
    for (const coin of upbit.warned) {
      if (blocks.some((b) => b.coin === coin && b.why === 'upbit' && b.to == null)) continue;
      blocks.push({ coin, from: now, to: null, why: 'upbit' });
      if (!first) signal(coin, `업비트 유의종목 지정: ${coin}`, '업비트', `https://upbit.com/exchange?code=CRIX.UPBIT.KRW-${coin}#${now}`);
    }
  }
  const seen = { ...(log.delistSeen || {}) };
  for (const a of binance || []) {
    if (seen[a.url]) continue;
    seen[a.url] = now;
    if (now - a.at > DELIST_LOOKBACK_MS) continue;
    for (const coin of delistCoins(a.title)) {
      if (krw && !krw.includes(coin)) continue;
      blocks.push({ coin, from: now, to: now + DELIST_BLOCK_MS, why: 'binance' });
      signal(coin, a.title, '바이낸스 공지', a.url);
    }
  }
  return { log: { ...log, blocks, delistSeen: seen, ...(krw ? { krw } : {}), signals: [...(log.signals || []), ...fresh] }, fresh };
}

export const activeBlocks = (blocks, now) => (blocks || []).filter((b) => b.from <= now && (b.to == null || now < b.to));
// 봉이 끝난 시각 t 에 경고 중이었나
export const blockedAt = (blocks, coin, t) => (blocks || []).some((b) => b.coin === coin && b.from <= t && (b.to == null || t < b.to));
