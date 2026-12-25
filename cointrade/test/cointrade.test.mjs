import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalString, checkOrder, marketOf } from '../protocol.mjs';
import { sign, verify } from '../signing.mjs';

test('코인 이름', () => {
  assert.equal(marketOf(' btc '), 'KRW-BTC');
  assert.equal(marketOf('KRW-ETH'), 'KRW-ETH');
  for (const bad of ['', 'KRW', 'BTC,ETH', 'BTC&x=1', 'BTC-USDT', null]) assert.equal(marketOf(bad), null);
});

test('주문 검사', () => {
  const buy = { type: 'buy', market: 'KRW-BTC', krw: 5000, refPrice: 1 };
  const sell = { type: 'sell', market: 'KRW-BTC', percent: 100, refPrice: 1 };
  assert.deepEqual(checkOrder(buy), []);
  assert.deepEqual(checkOrder(sell), []);
  for (const bad of [{ ...buy, krw: 4999 }, { ...buy, krw: 5000.5 }, { ...buy, krw: NaN }, { ...buy, krw: '9000' }, { ...buy, refPrice: 0 }, { ...buy, percent: 5 }, { ...buy, market: 'btc' }, { ...sell, percent: 0 }, { ...sell, percent: 101 }, { ...sell, krw: 1 }, { type: 'withdraw', market: 'KRW-BTC', refPrice: 1 }, null]) assert.ok(checkOrder(bad).length, JSON.stringify(bad));
});

test('서명: 어느 칸이든 바뀌면 틀림', () => {
  const c = { type: 'buy', market: 'KRW-BTC', krw: 5000, refPrice: 100, createdAt: 1, expiresAt: 2 };
  const signature = sign(c, 'id1', 's');
  assert.ok(verify({ ...c, signature }, 'id1', 's'));
  assert.ok(canonicalString(c, 'id1').startsWith('upbit|'));
  for (const p of [{ type: 'sell' }, { market: 'KRW-ETH' }, { krw: 50000 }, { percent: 1 }, { refPrice: 1 }, { createdAt: 9 }, { expiresAt: 9 }]) assert.ok(!verify({ ...c, ...p, signature }, 'id1', 's'));
  assert.ok(!verify({ ...c, signature }, 'id2', 's'));
  assert.ok(!verify({ ...c, signature }, 'id1', ''));
  assert.ok(!verify(c, 'id1', 's'));
});
