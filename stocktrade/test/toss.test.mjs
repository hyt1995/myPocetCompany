// 토스 클라이언트 요청 모양 테스트 (네트워크 없이)

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createToss } from '../worker/src/toss.js';

function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [match, reply] of routes) {
      if (String(url).includes(match) && (!reply.method || reply.method === (init.method || 'GET'))) {
        const r = typeof reply.body === 'function' ? reply.body(url, init, calls) : reply.body;
        return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status: reply.status || 200 });
      }
    }
    return new Response(JSON.stringify({ error: { code: 'not-found', message: url } }), { status: 404 });
  };
  f.calls = calls;
  return f;
}

const tokenRoute = ['/oauth2/token', { body: { access_token: 'T', expires_in: 3600 } }];
const mk = (fetchImpl) => createToss({ clientId: 'id', clientSecret: 'sec', tokenPath: join(mkdtempSync(join(tmpdir(), 'tk-')), 't.json'), fetchImpl, wait: async () => {} });

test('현재가: lastPrice·전일 종가를 숫자로', async () => {
  const f = fakeFetch([tokenRoute, ['/api/v1/prices', { body: { result: [{ symbol: '005930', lastPrice: '61200', basePrice: '60000' }] } }]]);
  const q = await mk(f).prices(['005930', '005930']);
  assert.deepEqual(q.get('005930'), { price: 61200, base: 60000, ts: null });
  assert.match(f.calls[1].url, /symbols=005930$/);
  assert.equal(f.calls[1].init.headers.Authorization, 'Bearer T');
});

test('주문: 계좌 헤더, 시장가는 price 없음, 지정가는 price', async () => {
  const f = fakeFetch([
    tokenRoute,
    ['/api/v1/accounts', { body: { result: [{ accountNo: '1-1', accountSeq: 7, accountType: 'BROKERAGE' }] } }],
    ['/api/v1/orders', { method: 'POST', body: { result: { orderId: 'o1', clientOrderId: 'c1' } } }],
  ]);
  const t = mk(f);
  const r = await t.placeOrder({ clientOrderId: 'c1', symbol: '005930', side: 'buy', orderType: 'MARKET', quantity: 2, price: 99 });
  assert.equal(r.orderId, 'o1');
  const post = f.calls.find((c) => c.init.method === 'POST' && c.url.endsWith('/api/v1/orders'));
  assert.equal(post.init.headers['X-Tossinvest-Account'], '7');
  assert.deepEqual(JSON.parse(post.init.body), { clientOrderId: 'c1', symbol: '005930', side: 'BUY', orderType: 'MARKET', timeInForce: 'DAY', quantity: 2 });
  await t.placeOrder({ clientOrderId: 'c2', symbol: '005930', side: 'sell', orderType: 'LIMIT', quantity: 1, price: 61200 });
  const post2 = f.calls.filter((c) => c.init.method === 'POST' && c.url.endsWith('/api/v1/orders'))[1];
  assert.equal(JSON.parse(post2.init.body).price, 61200);
  assert.equal(f.calls.filter((c) => c.url.includes('/accounts')).length, 1); // 계좌는 한 번만
});

test('주문은 실패해도 다시 보내지 않는다 (중복 주문 방지), 403 은 허용 IP 안내', async () => {
  const f = fakeFetch([
    tokenRoute,
    ['/api/v1/accounts', { body: { result: [{ accountSeq: 1, accountType: 'BROKERAGE' }] } }],
    ['/api/v1/orders', { method: 'POST', status: 500, body: { error: { code: 'internal', message: 'x' } } }],
  ]);
  await assert.rejects(mk(f).placeOrder({ clientOrderId: 'c', symbol: '005930', side: 'buy', orderType: 'MARKET', quantity: 1 }), /HTTP 500/);
  assert.equal(f.calls.filter((c) => c.init.method === 'POST' && c.url.endsWith('/orders')).length, 1);
  const g = fakeFetch([['/oauth2/token', { status: 403, body: '' }]]);
  await assert.rejects(mk(g).prices(['005930']), /허용 IP/);
});

test('장 운영: 오늘이 응답에 있으면 그 시간, 전·다음 영업일 사이면 휴장', async () => {
  const day = { date: '2026-12-14', integrated: { regularMarket: { startTime: '2026-12-14T09:00:00+09:00', endTime: '2026-12-14T15:30:00+09:00' } } };
  const f = fakeFetch([tokenRoute, ['/market-calendar/KR', { body: { result: { today: day } } }]]);
  assert.deepEqual(await mk(f).today('2026-12-14'), { date: '2026-12-14', open: true, startMin: 540, endMin: 930 });
  const h = fakeFetch([tokenRoute, ['/market-calendar/KR', { body: { result: { previousBusinessDay: { date: '2026-12-24' }, nextBusinessDay: { date: '2026-12-28' } } } }]]);
  assert.equal((await mk(h).today('2026-12-25')).open, false);
});

test('전일 종가: 오늘 봉은 건너뛰고 그 앞 봉 종가', async () => {
  const f = fakeFetch([tokenRoute, ['/api/v1/candles', { body: { result: { candles: [{ timestamp: '2026-12-14T00:00:00+09:00', closePrice: '62000' }, { timestamp: '2026-12-11T00:00:00+09:00', closePrice: '61000' }] } } }]]);
  assert.equal(await mk(f).prevClose('005930', '2026-12-14'), 61000);
  assert.match(f.calls[1].url, /interval=1d/);
});
