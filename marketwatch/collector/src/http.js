// 공개 API 호출 (시간 제한·오류는 예외로). 호출하는 쪽에서 잡아서 그 부분만 null 로 둔다.

const UA = 'mpc-market/1.0 (+personal market dashboard)';

export async function getJson(url, { headers = {}, timeoutMs = 15000 } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${url.split('?')[0]} ${text.slice(0, 120)}`);
  }
  return res.json();
}

export async function getText(url, { headers = {}, timeoutMs = 15000 } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url.split('?')[0]}`);
  return res.text();
}

// 기사 HTML: 바이트로 받아서 글자 인코딩(EUC-KR 등)을 보고 푼다. 실패 이유를 짧게 (언론사별 기록용).
export async function getHtml(url, { timeoutMs = 10000 } = {}) {
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  } catch (err) {
    const e = new Error(/timeout|abort/i.test(`${err.name} ${err.message}`) ? 'timeout' : `error ${String(err.message).slice(0, 60)}`);
    e.reason = /timeout|abort/i.test(`${err.name} ${err.message}`) ? 'timeout' : 'error';
    throw e;
  }
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status} ${url.split('?')[0]}`);
    e.reason = `http ${res.status}`;
    throw e;
  }
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') || '', finalUrl: res.url || url };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 실패해도 멈추지 않는다: [값 또는 null, 오류 메시지 또는 null]
export async function attempt(where, fn, errors) {
  try {
    return await fn();
  } catch (err) {
    errors.push({ where, message: String(err?.message || err).slice(0, 300) });
    return null;
  }
}
