// 업비트 실제 매매 (사장님 버튼) — mpc-worker 안에서 바이낸스와 따로 돈다. 여기서 오류가 나도 나머지는 계속 돈다.
// 명령은 리스너로만 받는다 (주기적으로 읽지 않음). 연결 신호만 5분마다 1번 쓴다.

import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collection, doc, onSnapshot, query, runTransaction, setDoc, where } from 'firebase/firestore';
import { COLLECTIONS, paperView } from '../../../cointrade/protocol.mjs';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { log } from '../log.js';
import { createUpbit } from './client.js';
import { openJournal } from './journal.js';
import { executeOrder, readAccount, recoverOrder } from './orders.js';

const JOURNAL = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/upbit/journal.json');
const PAPER = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/coinpaper/summary.json'); // 모의 직원 성적 (mpc-improve 가 매시간 씀)
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));

export function startUpbit() {
  const db = getDb();
  const live = { ...config.upbit.live, secret: config.commandSecret, hasKeys: Boolean(config.upbit.accessKey && config.upbit.secretKey) };
  const upbit = createUpbit(config.upbit);
  let journal = null;
  let journalError = '';
  try {
    journal = openJournal(JOURNAL);
  } catch (e) {
    journalError = e.message;
    log(`업비트: ${e.message}`);
  }

  const write = (col, id, data) => setDoc(doc(db, col, id), clean(data), { merge: true });
  const beat = () => write(COLLECTIONS.status, 'worker', { lastSeenAt: Date.now(), host: config.host, hasKeys: live.hasKeys, enabled: live.enabled && !journalError, hasSecret: Boolean(live.secret), maxOrderKrw: live.maxOrderKrw, maxDailyKrw: live.maxDailyKrw });
  // 모의 직원 성적 → /coins 화면. 파일이 바뀌었을 때만 (매시간 1번 쓰기)
  let paperAt = 0;
  async function publishPaper() {
    let at;
    try { at = statSync(PAPER).mtimeMs; } catch { return; } // 아직 없음
    if (at === paperAt) return;
    await setDoc(doc(db, COLLECTIONS.status, 'paper'), clean(paperView(JSON.parse(readFileSync(PAPER, 'utf8')))));
    paperAt = at;
  }
  const finish = (id, fields) => write(COLLECTIONS.commands, id, { ...fields, finishedAt: Date.now() });

  async function refresh() {
    if (!live.hasKeys) throw new Error('노트북 worker/.env 에 업비트 키가 없어요.');
    try {
      const a = await readAccount(upbit);
      await write(COLLECTIONS.status, 'account', { ...a, at: Date.now() });
      return { message: `잔고를 새로 읽었어요 (코인 ${a.holdings.length}개).` };
    } catch (e) {
      await write(COLLECTIONS.status, 'account', { error: e.message });
      throw e;
    }
  }

  // 체결 기록 + 명령 결과. 다 쓴 뒤에만 장부에 '알림 끝' 표시 → 중간에 꺼지면 다음에 켤 때 다시 한다 (같은 문서라 겹치지 않음)
  async function report(id, out) {
    const e = journal.get(id);
    if (out.result?.filled) {
      const { volume, funds, fee, price } = out.result;
      await write(COLLECTIONS.trades, id, { side: e.side, market: e.market, volume, funds, fee, price, at: e.at });
    }
    await finish(id, out);
    journal.put(id, { reported: true });
  }

  async function handle(id) {
    const ref = doc(db, COLLECTIONS.commands, id);
    const c = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists() || snap.data().status !== 'pending') return null;
      tx.update(ref, { status: 'running', startedAt: Date.now(), worker: config.host });
      return snap.data();
    });
    if (!c) return;
    let out;
    let ordered = false;
    try {
      if (c.type === 'refresh_account') out = { status: 'done', result: await refresh() };
      else {
        if (journalError) throw new Error(journalError);
        const seen = Boolean(journal.get(id));
        try {
          const result = await executeOrder(id, c, { upbit, journal, live });
          out = { status: 'done', result, error: null };
        } finally {
          ordered = !seen && Boolean(journal.get(id)); // 장부에 적었다 = 업비트에 보냈다
        }
      }
    } catch (e) {
      out = { status: 'failed', error: e.message };
    }
    log(`업비트 ${c.type} ${c.market || ''}: ${out.result?.message || out.error}`);
    if (!ordered) return finish(id, out);
    await report(id, out);
    await refresh().catch(() => {});
  }

  let tail = Promise.resolve(); // 한 번에 하나씩
  const enqueue = (name, fn) => {
    tail = tail.then(fn).catch((e) => log(`업비트 ${name} 오류: ${e.message}`));
  };

  enqueue('연결 신호', beat);
  enqueue('모의 성적', publishPaper);
  if (live.hasKeys) {
    if (journal) {
      enqueue('못 끝낸 주문 확인', async () => {
        for (const [id, e] of journal.unreported()) await report(id, await recoverOrder(id, e, { upbit, journal }));
      });
    }
    enqueue('잔고', refresh);
  }
  const timer = setInterval(() => {
    beat().catch((e) => log(`업비트 연결 신호 오류: ${e.message}`));
    publishPaper().catch((e) => log(`모의 성적 올리기 오류: ${e.message}`));
  }, config.heartbeatMs);
  const stop = onSnapshot(
    query(collection(db, COLLECTIONS.commands), where('status', '==', 'pending')),
    (snap) => snap.docChanges().forEach((ch) => ch.type === 'added' && enqueue('명령', () => handle(ch.doc.id))),
    (e) => log(`업비트 명령 구독 오류: ${e.message}`),
  );
  log(`업비트: 키 ${live.hasKeys ? '있음' : '없음'} · 실제 주문 ${live.enabled ? `켜짐 (⚠ 실제 돈, 매수 1번 ${live.maxOrderKrw}원 / 하루 ${live.maxDailyKrw}원)` : '꺼짐'}`);
  return () => {
    clearInterval(timer);
    stop();
  };
}
