// 외국 코인 뉴스 (노트북 worker/src/news-cli.js 가 3분마다 읽음): 기사 제목 → (코인, 호재/악재). 규칙으로만, AI 안 씀 (비용 0). 순수 로직.
// 값이 이미 오른 이야기("surges")·예측·의견·질문은 신호로 치지 않는다. 호재·악재 말이 같이 있으면 악재.

export const NEWS_FEEDS = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'The Block', url: 'https://www.theblock.co/rss.xml' },
  { source: 'Decrypt', url: 'https://decrypt.co/feed' },
];
export const NEWS_MAX_LAG_MIN = 30; // 발행 뒤 이보다 늦게 본 기사는 신호로 쓰지 않는다
const KEEP_MS = 60 * 86400e3;

// 순서가 중요: 'Bitcoin Cash'·'Ethereum Classic' 을 먼저 떼어 낸다
const COINS = [
  ['BCH', /\bbitcoin cash\b|\bBCH\b/gi], ['ETC', /\bethereum classic\b|\bETC\b/g],
  ['BTC', /\bbitcoin\b|\bBTC\b/gi], ['ETH', /\bethereum\b|\bether\b|\bETH\b/gi], ['XRP', /\bXRP\b|\bripple\b/gi], ['SOL', /\bSolana\b|\bSOL\b/g],
  ['DOGE', /\bdogecoin\b|\bDOGE\b/g], ['ADA', /\bCardano\b|\bADA\b/g], ['AVAX', /\bAvalanche\b|\bAVAX\b/g], ['LINK', /\bChainlink\b/gi],
  ['TRX', /\bTRON\b|\bTron\b|\bTRX\b/g], ['DOT', /\bPolkadot\b/gi], ['SUI', /\bSui\b|\bSUI\b/g], ['NEAR', /\bNEAR Protocol\b|\bNEAR\b/g],
  ['HBAR', /\bHedera\b|\bHBAR\b/g], ['XLM', /\bStellar\b|\bXLM\b/g],
];
const GOOD = /\bapprov(?:e|es|ed|al)\b|\bpartner(?:s|ed|ship)?\b|\bintegrat(?:e|es|ed|ion)\b|\badopt(?:s|ed|ion)?\b|\b(?:to )?list(?:s|ed|ing)? on\b|\binflows?\b|\bbuys?\b|\bacquires?\b|\baccumulat(?:e|es|ed|ing)\b|\btreasury\b|\bgreen ?lights?\b|\bwins?\b|\bgoes live\b|\blaunch(?:es|ed)?\b.*\b(?:etf|futures|fund|staking)\b|\bfiles? for\b.*\betf\b/i;
const BAD = /\bhack(?:ed|s|er|ers)?\b|\bexploit(?:ed|s)?\b|\blawsuit\b|\bsu(?:es|ed)\b|\bcharg(?:es|ed)\b|\bdelist(?:s|ed|ing)?\b|\bban(?:s|ned)?\b|\boutage\b|\bhalt(?:s|ed)?\b|\bprobe\b|\binvestigat|\bliquidat|\boutflows?\b|\bplunge|\bcrash|\btumbl|\bslump|\bsell-?off\b|\bdump|\bunlocks?\b|\breject(?:s|ed)?\b|\bden(?:ies|ied)\b|\bdelay(?:s|ed)?\b|\bstolen\b|\bfraud\b|\bsells?\b|\bsold\b|\bslips?\b|\bfalls?\b|\bdrops?\b/i;
const NOISE = /\?|\bcould\b|\bmay\b|\bmight\b|\bprice (?:prediction|analysis|forecast)\b|\banalysts?\b|\bopinion\b|\bsurg|\bsoar|\brall(?:y|ies)|\bjumps?\b|\bhere'?s (?:why|what)\b|\bweek in\b|\bexplained\b|\bwhat to\b|\bsays\b|\bpredicts?\b/i;

export function classifyTitle(title) {
  let rest = String(title || '');
  const coins = [];
  for (const [coin, re] of COINS) {
    const next = rest.replace(re, ' ');
    if (next !== rest) { coins.push(coin); rest = next; }
  }
  if (!coins.length || coins.length > 3) return null;
  if (BAD.test(title)) return { coins, good: false };
  if (NOISE.test(title) || !GOOD.test(title)) return null;
  return { coins, good: true };
}

const decode = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export function parseFeed(xml) {
  const tag = (s, t) => { const m = new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, 'i').exec(s); return m ? decode(m[1]) : ''; };
  return [...String(xml).matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, 50)
    .map(([it]) => ({ title: tag(it, 'title').slice(0, 300), url: tag(it, 'link').slice(0, 500), published: Date.parse(tag(it, 'pubDate')) }))
    .filter((x) => x.title && x.url && Number.isFinite(x.published));
}

// 기록에 새 기사 더하기. at = 우리가 처음 본 시각 (매매는 이 시각부터만 쓴다). seen = 이미 본 주소
export function addNews(log, items, now) {
  const seen = { ...(log.seen || {}) };
  const signals = [...(log.signals || [])];
  const fresh = [];
  for (const it of items) {
    if (seen[it.url]) continue;
    seen[it.url] = now;
    const lagMin = Math.round((now - it.published) / 60e3);
    if (lagMin > NEWS_MAX_LAG_MIN || lagMin < -5) continue;
    const c = classifyTitle(it.title);
    if (!c) continue;
    for (const coin of c.coins) fresh.push({ at: now, coin, good: c.good, title: it.title, source: it.source, url: it.url, lagMin });
  }
  for (const k of Object.keys(seen)) if (now - seen[k] > KEEP_MS) delete seen[k];
  return { log: { ...log, seen, signals: [...signals, ...fresh].filter((s) => now - s.at < KEEP_MS) }, fresh };
}
