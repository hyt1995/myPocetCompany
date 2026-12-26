// 업비트 실제 주문 (사장님 버튼) 처리. 계산 작업(과거 시험·모의)과 다른 줄에서 돌아서 서로 기다리지 않는다.

import { COLLECTIONS } from '../../../protocol.mjs';
import { config } from '../config.js';
import { log } from '../log.js';
import { DATA_DIR, files } from '../paths.js';
import { claimCommand, mergeDoc, onPendingCommands } from '../store.js';
import { createUpbit } from './client.js';
import { openJournal } from './journal.js';
import { executeOrder, readAccount, recoverOrder } from './orders.js';

export function startOrders({ moveProblem = '' } = {}) {
  const { live } = config;
  const upbit = createUpbit(config.upbit);
  let journal = null;
  let journalError = moveProblem;
  if (!journalError) {
    try {
      journal = openJournal(files(DATA_DIR).journal);
    } catch (e) {
      journalError = e.message;
    }
  }
  if (journalError) log(`업비트 주문 막음: ${journalError}`);
  const finish = (id, fields) => mergeDoc(COLLECTIONS.commands, id, { ...fields, finishedAt: Date.now() });

  async function refresh() {
    if (!live.hasKeys) throw new Error('노트북 cointrade/worker/.env 에 업비트 키가 없어요.');
    try {
      const a = await readAccount(upbit);
      await mergeDoc(COLLECTIONS.status, 'account', { ...a, at: Date.now() });
      return { message: `잔고를 새로 읽었어요 (코인 ${a.holdings.length}개).` };
    } catch (e) {
      await mergeDoc(COLLECTIONS.status, 'account', { error: e.message });
      throw e;
    }
  }

  // 체결 기록 + 명령 결과. 다 쓴 뒤에만 장부에 '알림 끝' 표시 → 중간에 꺼지면 다음에 켤 때 다시 한다 (같은 문서라 겹치지 않음)
  async function report(id, out) {
    const e = journal.get(id);
    if (out.result?.filled) {
      const { volume, funds, fee, price } = out.result;
      await mergeDoc(COLLECTIONS.trades, id, { side: e.side, market: e.market, volume, funds, fee, price, at: e.at });
    }
    await finish(id, out);
    journal.put(id, { reported: true });
  }

  async function handle(id) {
    const c = await claimCommand(id);
    if (!c) return;
    let out;
    let ordered = false;
    try {
      if (c.type === 'refresh_account') out = { status: 'done', result: await refresh() };
      else {
        if (journalError) throw new Error(journalError);
        const seen = Boolean(journal.get(id));
        try {
          out = { status: 'done', result: await executeOrder(id, c, { upbit, journal, live }), error: null };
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
  if (live.hasKeys) {
    if (journal) enqueue('못 끝낸 주문 확인', async () => {
      for (const [id, e] of journal.unreported()) await report(id, await recoverOrder(id, e, { upbit, journal }));
    });
    enqueue('잔고', refresh);
  }
  onPendingCommands((id) => enqueue('명령', () => handle(id)), (e) => log(`업비트 명령 구독 오류: ${e.message}`));
  log(`업비트: 키 ${live.hasKeys ? '있음' : '없음'} · 실제 주문 ${live.enabled ? `켜짐 (⚠ 실제 돈, 매수 1번 ${live.maxOrderKrw}원 / 하루 ${live.maxDailyKrw}원)` : '꺼짐'}`);
  return { status: () => ({ hasKeys: live.hasKeys, enabled: live.enabled && !journalError, hasSecret: Boolean(live.secret), maxOrderKrw: live.maxOrderKrw, maxDailyKrw: live.maxDailyKrw, orderProblem: journalError }) };
}
