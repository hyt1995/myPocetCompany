// 업비트 실제 주문 (외부 연결 없음, 가짜 업비트)
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sign } from '../signing.mjs';
import { UpbitError, createUpbit, makeToken } from '../worker/src/upbit/client.js';
import { kstDay, openJournal } from '../worker/src/upbit/journal.js';
import { executeOrder, readAccount, recoverOrder, volumePart } from '../worker/src/upbit/orders.js';

const NOW = Date.UTC(2026, 11, 26, 3);
const live = { enabled: true, hasKeys: true, secret: 's', maxOrderKrw: 50_000, maxDailyKrw: 100_000 };
const path = () => join(mkdtempSync(join(tmpdir(), 'upbit-')), 'j.json');
const cmd = (id, o = {}) => {
  const c = { type: 'buy', market: 'KRW-BTC', refPrice: 100, createdAt: NOW - 1000, expiresAt: NOW + 299_000, ...(o.type === 'sell' ? {} : { krw: 10_000 }), ...o };
  return { ...c, signature: sign(c, id, 's') };
};
function fake(over = {}) {
  const sent = [];
  return {
    sent,
    prices: async (m) => new Map(m.map((x) => [x, 100])),
    chance: async () => ({ bid_fee: '0.0005', market: { bid: { min_total: '5000' }, ask: { min_total: '5000' } }, bid_account: { balance: '1000000' }, ask_account: { balance: '200.12345678' } }),
    placeOrder: async (o) => { sent.push(o); return { uuid: 'u', state: 'wait' }; },
    orderByIdentifier: async () => ({ state: 'cancel', executed_volume: '99.9', paid_fee: '5', trades: [{ funds: '4000' }, { funds: '5990' }] }),
    ...over,
  };
}
const ctx = (u, j, o = {}) => ({ upbit: u, journal: j, live, now: () => NOW, tries: 3, pauseMs: 0, ...o });

test('인증: HS512, 보낸 순서 그대로 SHA512 해시', () => {
  const [h, p, s] = makeToken({ accessKey: 'a', secretKey: 'k' }, { market: 'KRW-BTC', side: 'bid' }, 'n').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'HS512', typ: 'JWT' });
  const body = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(body.query_hash, createHash('sha512').update('market=KRW-BTC&side=bid').digest('hex'));
  assert.equal(s, createHmac('sha512', 'k').update(`${h}.${p}`).digest('base64url'));
  assert.equal(JSON.parse(Buffer.from(makeToken({ accessKey: 'a', secretKey: 'k' }, {}).split('.')[1], 'base64url')).query_hash, undefined);
});

test('시장가 매수: 총액만 보내고, 나머지가 취소돼도 체결로 본다', async () => {
  const u = fake(); const j = openJournal(path());
  const r = await executeOrder('A', cmd('A'), ctx(u, j));
  assert.deepEqual(u.sent, [{ market: 'KRW-BTC', side: 'bid', price: '10000', ord_type: 'price', identifier: 'mpc-A' }]);
  assert.equal(r.filled, true); assert.equal(r.funds, 9990); assert.equal(r.price, 100);
  assert.equal(j.boughtOn(kstDay(NOW)), 10_000);
});

test('시장가 매도: 수량만, 100% 는 잔고 그대로, 50% 는 내림', async () => {
  const u = fake(); const j = openJournal(path());
  await executeOrder('S', cmd('S', { type: 'sell', percent: 100 }), ctx(u, j));
  await executeOrder('H', cmd('H', { type: 'sell', percent: 50 }), ctx(u, j));
  assert.deepEqual(u.sent[0], { market: 'KRW-BTC', side: 'ask', volume: '200.12345678', ord_type: 'market', identifier: 'mpc-S' });
  assert.equal(u.sent[1].volume, '100.06172839');
  assert.equal(volumePart('0.00000003', 50), '0.00000001');
});

test('막아야 할 때는 업비트에 주문을 보내지 않는다', async () => {
  const cases = [
    [cmd('A'), { live: { ...live, enabled: false } }, /UPBIT_LIVE_ENABLED/],
    [cmd('A'), { live: { ...live, hasKeys: false } }, /키가 없/],
    [cmd('A'), { live: { ...live, secret: '' } }, /서명/],
    [{ ...cmd('A'), krw: 49_000 }, {}, /서명/],
    [cmd('B'), {}, /서명/],
    [cmd('A', { expiresAt: NOW - 1 }), {}, /만료/],
    [cmd('A', { createdAt: NOW - 600_000 }), {}, /만료/],
    [cmd('A', { krw: 50_001 }), {}, /1번 매수 한도/],
    [cmd('A'), { live: { ...live, maxOrderKrw: 0 } }, /1번 매수 한도/],
    [cmd('A', { refPrice: 97 }), {}, /움직여서/],
    [cmd('A'), { upbit: { chance: async () => ({ bid_fee: '0.0005', bid_account: { balance: '10000' } }) } }, /원화가 부족/],
    [cmd('A', { type: 'sell', percent: 1 }), {}, /최소 주문/],
    [cmd('A'), { upbit: { prices: async () => { throw new UpbitError('x', { uncertain: true }); } } }, /x/],
  ];
  for (const [c, o, re] of cases) {
    const u = fake(o.upbit); const j = openJournal(path());
    await assert.rejects(executeOrder('A', c, { ...ctx(u, j), ...(o.live ? { live: o.live } : {}) }), re);
    assert.equal(u.sent.length, 0, String(re));
    assert.equal(j.get('A'), null);
  }
});

test('같은 명령은 다시 켜도 한 번만, 하루 한도는 노트북 장부로', async () => {
  const p = path(); const u = fake();
  await executeOrder('A', cmd('A', { krw: 50_000 }), ctx(u, openJournal(p)));
  await assert.rejects(executeOrder('A', cmd('A', { krw: 50_000 }), ctx(u, openJournal(p))), /이미 처리/);
  await executeOrder('B', cmd('B', { krw: 50_000 }), ctx(u, openJournal(p)));
  await assert.rejects(executeOrder('C', cmd('C'), ctx(u, openJournal(p))), /하루 매수 한도/);
  assert.equal(u.sent.length, 2);
  writeFileSync(p, '{깨짐');
  assert.throws(() => openJournal(p), /장부 파일이 깨졌/);
});

test('응답이 끊기면 다시 보내지 않고 조회로 확인, 못 찾으면 모름 + 한도에 셈', async () => {
  let n = 0;
  const lost = async () => { n += 1; throw new UpbitError('끊김', { uncertain: true }); };
  const j = openJournal(path());
  assert.equal((await executeOrder('A', cmd('A'), ctx(fake({ placeOrder: lost }), j))).filled, true);
  const none = async () => { throw new UpbitError('없음', { status: 404 }); };
  await assert.rejects(executeOrder('B', cmd('B'), ctx(fake({ placeOrder: lost, orderByIdentifier: none }), j)), /다시 누르지 말고/);
  assert.equal(n, 2, '주문은 명령마다 한 번');
  assert.equal(j.get('B').state, 'unknown');
  assert.equal(j.boughtOn(kstDay(NOW)), 20_000);
  // 업비트가 확실히 거절한 것은 한도에서 뺀다
  await assert.rejects(executeOrder('C', cmd('C'), ctx(fake({ placeOrder: async () => { throw new UpbitError('거절', { status: 400 }); } }), j)), /거절/);
  assert.equal(j.boughtOn(kstDay(NOW)), 20_000);
});

test('보내기 전에 장부에 적고, 중간에 꺼졌으면 조회만 해서 마무리', async () => {
  const p = path();
  const u = fake({ placeOrder: async () => { assert.equal(JSON.parse(readFileSync(p, 'utf8')).A.state, 'sending'); return {}; } });
  const j = openJournal(p);
  await executeOrder('A', cmd('A'), ctx(u, j));
  j.put('Z', { at: NOW, side: 'buy', market: 'KRW-BTC', krw: 1, state: 'sending', reported: false });
  assert.deepEqual(j.unreported().map(([id]) => id), ['A', 'Z']);
  const u2 = fake();
  const r = await recoverOrder('Z', j.get('Z'), { upbit: u2, journal: j, pauseMs: 0 });
  assert.equal(r.status, 'done'); assert.equal(u2.sent.length, 0);
});

test('HTTP: POST 는 JSON, 오류를 사람 말로, 5xx·끊김만 모름', async () => {
  const seen = [];
  const mk = (status, body) => createUpbit({ accessKey: 'a', secretKey: 'k', fetchFn: async (url, init) => { seen.push([url, init]); if (status === 0) throw new Error('x'); return new Response(JSON.stringify(body), { status }); } });
  await mk(201, { uuid: 'u' }).placeOrder({ market: 'KRW-BTC', side: 'bid' });
  assert.equal(seen[0][0], 'https://api.upbit.com/v1/orders');
  assert.equal(seen[0][1].body, '{"market":"KRW-BTC","side":"bid"}');
  await assert.rejects(mk(401, { error: { name: 'no_authorization_ip' } }).accounts(), (e) => /공인 IP/.test(e.message) && !e.uncertain);
  await assert.rejects(mk(503, {}).accounts(), (e) => e.uncertain);
  await assert.rejects(mk(0).accounts(), (e) => e.uncertain);
});

test('잔고: 원화 마켓에 없는 코인은 시세를 묻지 않는다', async () => {
  const asked = [];
  const a = await readAccount({
    accounts: async () => [{ currency: 'KRW', balance: '1000', locked: '0' }, { currency: 'BTC', balance: '1', locked: '1', avg_buy_price: '50', unit_currency: 'KRW' }, { currency: 'OLD', balance: '3', locked: '0' }],
    markets: async () => [{ market: 'KRW-BTC', korean_name: '비트코인' }],
    prices: async (m) => { asked.push(...m); return new Map([['KRW-BTC', 100]]); },
  });
  assert.deepEqual(asked, ['KRW-BTC']);
  assert.equal(a.coinValue, 200); assert.equal(a.holdings[0].pnlPct, 100); assert.deepEqual(a.others, ['OLD']);
});
