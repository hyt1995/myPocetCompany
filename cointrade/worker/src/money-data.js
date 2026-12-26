// ETF·스테이블코인 자료 받기. 3시간에 한 번만 (하루 1개짜리 숫자). 실패하면 전에 받은 것을 쓰고 이유를 돌려준다. 키 없음.
import { resolve } from 'node:path';
import { ETF_URL, STABLE_URL, etfRows, stableRows } from '../../money.mjs';
import { readJson, writeJson } from './store-json.js';

export const moneyPath = (dataDir) => resolve(dataDir, 'money.json');
const REFRESH_MS = 3 * 3600e3;
const RETRY_MS = 30 * 60e3;

export async function loadMoney({ dataDir, now, getJson }) {
  const path = moneyPath(dataDir);
  const have = readJson(path, {});
  const problems = [];
  let changed = false;
  for (const [key, label, url, parse] of [['etf', '비트코인 ETF 자금', ETF_URL, etfRows], ['stable', '스테이블코인 발행량', STABLE_URL, stableRows]]) {
    const old = have[key] || {};
    if (now - (old.triedAt || 0) >= (old.error ? RETRY_MS : REFRESH_MS)) {
      changed = true;
      try {
        const rows = parse(await getJson(url));
        if (rows.length < 30) throw new Error('자료가 비었거나 형식이 달라요');
        have[key] = { rows, triedAt: now, error: '' };
      } catch (e) { have[key] = { rows: old.rows || [], triedAt: now, error: String(e.message).slice(0, 120) }; }
    }
    if (have[key]?.error) problems.push(`${label}: ${have[key].error}`);
  }
  if (changed) writeJson(path, have);
  return { etf: have.etf?.rows || [], stable: have.stable?.rows || [], problems };
}
