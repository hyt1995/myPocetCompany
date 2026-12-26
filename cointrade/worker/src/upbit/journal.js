// 실제 주문 장부 (노트북 파일 cointrade/worker/data/upbit/journal.json).
// Firestore 는 열려 있어서 믿지 않는다: 같은 명령을 다시 실행하지 않기, 하루 매수 한도는 이 파일로만 판단한다.
// 주문을 보내기 '전에' 적는다. 파일이 깨졌으면 빈 장부로 시작하지 않고 주문을 막는다.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KEEP_MS = 90 * 86400e3;
export const kstDay = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

export function openJournal(path) {
  let entries = {};
  if (existsSync(path)) {
    try {
      entries = JSON.parse(readFileSync(path, 'utf8'));
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error();
    } catch {
      throw new Error(`실제 주문 장부 파일이 깨졌어요 (${path}). 업비트 주문 내역을 확인한 뒤 파일을 옮겨 주세요. 그 전까지 주문을 막아요.`);
    }
  }
  const flush = () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(entries, null, 1), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  return {
    get: (id) => entries[id] || null,
    put(id, patch) {
      entries[id] = { ...(entries[id] || {}), ...patch };
      for (const [k, e] of Object.entries(entries)) if (k !== id && e.reported && Date.now() - e.at > KEEP_MS) delete entries[k];
      flush();
      return entries[id];
    },
    // 거절이 확실한 것(failed)만 빼고 다 더한다. 결과를 모르는 주문도 쓴 것으로 센다.
    boughtOn: (day) => Object.values(entries).filter((e) => e.side === 'buy' && e.state !== 'failed' && kstDay(e.at) === day).reduce((s, e) => s + e.krw, 0),
    unreported: () => Object.entries(entries).filter(([, e]) => !e.reported),
  };
}
