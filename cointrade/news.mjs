// 외국 코인 뉴스 (노트북 worker/src/news-cli.js 가 3분 또는 10분마다 읽음): 기사 제목 → (코인, 호재/악재). 규칙으로만, AI 안 씀 (비용 0). 순수 로직.
// 값이 이미 오른 이야기("surges")·예측·의견·질문은 신호로 치지 않는다. 호재·악재 말이 같이 있으면 악재 (소송 취하·금지 해제는 호재).
// 악재는 두 가지: 진짜 사건 = 새로 안 사고 들고 있으면 팜 / 약한 것(weak: 의견·"값이 내렸다") = 새로 안 사기만.
// 시장 전체 악재(coin 'ALL': 큰 거래소·스테이블코인 사고, 금지, 폭락, 금리 인상)는 모든 코인에 적용. 시장 전체 호재는 쓰지 않는다 (16개를 한꺼번에 사게 됨).

// everyMin: 읽는 간격. 글이 적거나 요청 한도가 있는 곳은 10분
export const NEWS_FEEDS = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml', everyMin: 20 }, // 요청 한도가 빡빡함 (12/31 429)
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss', everyMin: 3 },
  { source: 'The Block', url: 'https://www.theblock.co/rss.xml', everyMin: 3 },
  { source: 'Decrypt', url: 'https://decrypt.co/feed', everyMin: 3 },
  { source: 'BeInCrypto', url: 'https://beincrypto.com/feed/', everyMin: 3 },
  { source: 'CryptoSlate', url: 'https://cryptoslate.com/feed/', everyMin: 10 },
  { source: 'Bitcoin.com News', url: 'https://news.bitcoin.com/feed/', everyMin: 10 },
  { source: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/feed', everyMin: 10 },
  { source: 'The Defiant', url: 'https://thedefiant.io/api/feed', everyMin: 10 },
  // 12/31 사장님: CoinDesk 가 429 로 막혀 무료 RSS 2곳 + 구글 뉴스로 받는 CoinDesk 를 더함. 같은 기사는 제목으로 한 번만 (addNews)
  { source: 'Blockworks', url: 'https://blockworks.com/feed', everyMin: 10 },
  { source: 'DL News', url: 'https://www.dlnews.com/arc/outboundfeeds/rss/', everyMin: 10 },
  { source: 'CoinDesk (구글 뉴스)', url: 'https://news.google.com/rss/search?q=site:coindesk.com+when:1d&hl=en-US&gl=US&ceid=US:en', everyMin: 10, dropSuffix: ' - CoinDesk' },
];
const REFUSED_RETRY_MIN = 30; // 사이트가 거절(4xx)하면 자주 두드리지 않는다
const REFUSED_MAX_MIN = 360; // 계속 거절하면 30·60·120·240·360분으로 늘린다 (12/31: CoinDesk 429 가 계속 떠서)
// 거절(4xx) 뒤 다음 시도까지 몇 분: 연속 거절 횟수(fails)로 두 배씩, 사이트가 Retry-After 로 더 길게 말하면 그만큼
export function refusedWaitMin(state) {
  const n = Math.max(1, state?.fails || 1);
  return Math.min(REFUSED_MAX_MIN, Math.max(REFUSED_RETRY_MIN * 2 ** (n - 1), Math.ceil((state?.retryAfterSec || 0) / 60)));
}
export function feedDue(f, state, now) {
  if (!state?.tried) return true;
  const wait = state.ok === false && /HTTP 4\d\d/.test(state.error || '') ? refusedWaitMin(state) : f.everyMin;
  return now - state.tried >= wait * 60e3 - 30e3;
}
export const NEWS_MAX_LAG_MIN = 30; // 발행 뒤 이보다 늦게 본 기사는 신호로 쓰지 않는다
const KEEP_MS = 60 * 86400e3;

// 순서가 중요: 'Bitcoin Cash'·'Ethereum Classic' 을 먼저 떼어 낸다
const COINS = [
  ['BCH', /\bbitcoin cash\b|\bBCH\b/gi], ['ETC', /\bethereum classic\b|\bETC\b/g],
  ['BTC', /\bbitcoin\b|\bBTC\b/gi], ['ETH', /\bethereum\b|\bether\b|\bETH\b/gi], ['XRP', /\bXRP\b|\bripple\b/gi], ['SOL', /\bSolana\b|\bSOL\b/g],
  ['DOGE', /\b[Dd]ogecoin\b|\bDOGE\b/g], ['ADA', /\bCardano\b|\bADA\b/g], ['AVAX', /\bAvalanche\b|\bAVAX\b/g], ['LINK', /\bChainlink\b/gi],
  ['TRX', /\bTRON\b|\bTron\b|\bTRX\b/g], ['DOT', /\bPolkadot\b/gi], ['SUI', /\bSui\b|\bSUI\b/g], ['NEAR', /\bNEAR Protocol\b|\bNEAR\b/g],
  ['HBAR', /\bHedera\b|\bHBAR\b/g], ['XLM', /\bStellar\b|\bXLM\b/g],
];
const GOOD = /\bapprov(?:e|es|ed|al)\b|\bpartner(?:s|ed|ship)?\b|\bintegrat(?:e|es|ed|ion)\b|\badopt(?:s|ed|ion)?\b|\b(?:to )?list(?:s|ed|ing)? on\b|\binflows?\b|\bbuys?\b|\bacquires?\b|\baccumulat(?:e|es|ed|ing)\b|\btreasury\b|\bgreen ?lights?\b|\bwins?\b|\bgoes live\b|\blaunch(?:es|ed)?\b.*\b(?:etfs?|futures|fund|staking)\b|\bfiles? for\b.*\betfs?\b|\bpurchases?\b|\bdraws?\b.*\$\d/i;
const BAD = /\bhack(?:ed|s|er|ers)?\b|\bexploit(?:ed|s)?\b|\blawsuit\b|\bsu(?:es|ed)\b|\bcharg(?:es|ed)\b|\bdelist(?:s|ed|ing)?\b|\bban(?:s|ned)?\b|\boutage\b|\bhalt(?:s|ed)?\b|\bprobe\b|\binvestigat|\bliquidat|\boutflows?\b|\bplunge|\bcrash|\btumbl|\bslump|\bsell-?off\b|\bdump|\bunlocks?\b|\breject(?:s|ed)?\b|\bden(?:ies|ied)\b|\bdelay(?:s|ed)?\b|\bstolen\b|\bfraud\b|\bsells?\b|\bsold\b|\bslips?\b|\bfalls?\b|\bdrops?\b|\bsinks?\b|\bslides?\b|\bsheds?\b|\bcapitulation\b|\bwilts?\b/i;
const RELIEF = /\b(?:drop(?:s|ped)?|dismiss(?:es|ed)?|ends?|ended|clos(?:es|ed)|settl(?:es|ed)|withdraws?|withdrew|wins?|tosses|lift(?:s|ed)?|overturns?|revers(?:es|ed))\b.*\b(?:lawsuit|case|probe|investigation|charges|ban|appeal)\b|\b(?:lawsuit|case|probe|investigation|charges|ban|appeal)\b.*\b(?:dropped|dismissed|ended|closed|settled|lifted|overturned|tossed)\b|\b(?:revers(?:es|ed|ing)|end(?:s|ed|ing)|snap(?:s|ped|ping)?|break(?:s|ing)?)\b.*\boutflows?\b/i;
const WEAK_ONLY = /\bsells?\b|\bsold\b|\bslips?\b|\bfalls?\b|\bdrops?\b|\bslides?\b|\bwilts?\b/gi; // 값 이야기이거나 뜻이 여러 가지인 말
const OPINION = /\?|\bcould\b|\bmay\b|\bmight\b|\bprice (?:prediction|analysis|forecast)\b|\banalysts?\b|\bopinion\b|\bhere'?s (?:why|what)\b|\bweek in\b|\bexplained\b|\bwhat to\b|\bsays\b|\bpredicts?\b|\bwarns?\b|\brisks?\b|\breport\b|\brecover|\bwhite ?hats?\b|\brefund|\bcompensat|\bannual\b|\bthis year\b|\baccounted\b/i; // 의견 + 지난 일 정리
const BIG_VENUE = /\b(?:Binance|Coinbase|Upbit|Bithumb|Kraken|OKX|Bybit|Tether|USDT|USDC)\b/i;
const VENUE_TROUBLE = /\bhack(?:ed|s)?\b|\bexploit(?:ed)?\b|\bstolen\b|\b(?:halt|freez|suspend|paus)\w*\b.*\bwithdrawals?\b|\bwithdrawals?\b.*\b(?:halt|frozen|suspend|paus)\w*|\binsolven|\bbankrupt|\bde-?peg/i;
const MARKET_BAD = /\bcrypto(?:currency|currencies)?(?: markets?)?\b.*\b(?:crash(?:es|ed)?|plunges?|plunged|sell-?off|bloodbath|crackdown|outlaws?)\b|\b(?:bans|banned|outlaws|outlawed)\b.*\bcrypto(?:currency|currencies)?\b|\bFed\b.*\b(?:hikes?|raises?)\b.*\brates?\b/i;
const NOISE = /\b(?:the )?year in\b|\btop \d+\b|\bbiggest stories\b|\bmorning minute\b|\?|\bcould\b|\bmay\b|\bmight\b|\bprice (?:prediction|analysis|forecast)\b|\banalysts?\b|\bopinion\b|\bsurg|\bsoar|\brall(?:y|ies)|\bjumps?\b|\bhere'?s (?:why|what)\b|\bweek in\b|\bexplained\b|\bwhat to\b|\bsays\b|\bpredicts?\b/i;

export function classifyTitle(title) {
  let rest = String(title || '').replace(/\bwrapped (?:bitcoin|ether|btc|eth)\b/gi, ' ');
  const coins = [];
  for (const [coin, re] of COINS) {
    const next = rest.replace(re, ' ');
    if (next !== rest) { coins.push(coin); rest = next; }
  }
  if (!RELIEF.test(title) && !OPINION.test(title) && ((BIG_VENUE.test(title) && VENUE_TROUBLE.test(title)) || MARKET_BAD.test(title))) return { coins: ['ALL'], good: false };
  if (!coins.length || coins.length > 3) return null;
  if (RELIEF.test(title)) return OPINION.test(title) ? null : { coins, good: true };
  if (BAD.test(title)) return { coins, good: false, ...(OPINION.test(title) || !BAD.test(String(title).replace(WEAK_ONLY, ' ')) ? { weak: true } : {}) };
  if (NOISE.test(title) || !GOOD.test(title)) return null;
  return { coins, good: true };
}

export function ignoredWhy(title) {
  const t = String(title || '');
  if (NOISE.test(t) || OPINION.test(t)) return '예상·의견·정리 글';
  return COINS.some(([, re]) => new RegExp(re.source, re.flags.replace('g', '')).test(t)) ? '호재·악재 말이 없음' : '우리가 보는 코인 이름이 없음';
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
// 같은 기사인지 볼 제목 열쇠 (여러 곳·구글 뉴스로 같은 제목이 오면 한 번만)
export const titleKey = (t) => String(t || '').toLowerCase().replace(/\s+-\s+[^-]{2,40}$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function addNews(log, items, now) {
  const seen = { ...(log.seen || {}) };
  const seenTitle = { ...(log.seenTitle || {}) };
  const signals = [...(log.signals || [])];
  const fresh = [];
  const read = [...(log.read || [])]; // 읽은 새 기사와 판단 (화면용, 최근 60개)
  for (const it of items) {
    if (seen[it.url]) continue;
    seen[it.url] = now;
    const tk = titleKey(it.title);
    if (tk && seenTitle[tk]) continue; // 다른 곳에서 이미 본 같은 기사
    if (tk) seenTitle[tk] = now;
    const lagMin = Math.round((now - it.published) / 60e3);
    const c = classifyTitle(it.title);
    const late = lagMin > NEWS_MAX_LAG_MIN || lagMin < -5;
    if (lagMin < 24 * 60) read.push({ at: now, published: it.published, title: it.title, source: it.source, url: it.url, why: late ? '나온 지 30분 넘음' : c ? '' : ignoredWhy(it.title) });
    if (late || !c) continue;
    for (const coin of c.coins) fresh.push({ at: now, coin, good: c.good, ...(c.weak ? { weak: true } : {}), title: it.title, source: it.source, url: it.url, lagMin });
  }
  for (const k of Object.keys(seen)) if (now - seen[k] > KEEP_MS) delete seen[k];
  for (const k of Object.keys(seenTitle)) if (now - seenTitle[k] > 3 * 86400e3) delete seenTitle[k];
  return { log: { ...log, seen, seenTitle, read: read.sort((a, b) => a.published - b.published).slice(-60), signals: [...signals, ...fresh].filter((s) => now - s.at < KEEP_MS) }, fresh };
}
