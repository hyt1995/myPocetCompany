// 뉴스 속보 신호 순수 로직 (marketwatch/newsflash.mjs)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyHeadline, matchStocks, mergeFlash, nameIndex } from '../newsflash.mjs';

const idx = nameIndex([
  ['000660', 'SK하이닉스'], ['034730', 'SK'], ['005930', '삼성전자'], ['005935', '삼성전자우'],
  ['054920', '한컴위드'], ['001680', '대상'], ['950130', '엑세스바이오'], ['900140', '엘브이엠씨'], ['000990', 'DB하이텍'], ['111111', '두나'],
]);
const T0 = Date.parse('2026-12-24T00:05:00Z'); // 09:05 KST

test('제목 → 호재/악재·강도 (악재 말이 하나라도 있으면 악재)', () => {
  assert.deepEqual(classifyHeadline('[특징주] 한컴위드, PQC 특허 등록에 급등').tone, 'good');
  assert.equal(classifyHeadline('한컴위드, 1000억 공급계약 체결').strength, 3);
  assert.equal(classifyHeadline('엑세스바이오, 美 업체와 수주').strength, 2);
  assert.equal(classifyHeadline('[특징주] 엘브이엠씨 급등').strength, 1);
  assert.equal(classifyHeadline('DB하이텍, 유상증자 결정에 급등').tone, 'bad');
  assert.equal(classifyHeadline('코스피 마감 시황').tone, null);
});

test('종목 찾기: 긴 이름 먼저, 흔한 두 글자 낱말(대상)·다른 낱말 안 두 글자는 안 셈', () => {
  assert.deepEqual(matchStocks('SK하이닉스, HBM 수주', idx).map((m) => m.symbol), ['000660']);
  assert.deepEqual(matchStocks('삼성전자우 신고가', idx).map((m) => m.symbol), ['005935']);
  assert.deepEqual(matchStocks('지원 대상 확대에 수혜', idx), []);
  assert.deepEqual(matchStocks('하나두나 기대감', idx), []);
  assert.deepEqual(matchStocks('[특징주] 두나, 공급계약', idx).map((m) => m.symbol), ['111111']);
});

test('신호 합치기: 첫 보도 시각·제목은 처음 것, 강도는 센 것, 그날 악재 나오면 악재, 날짜 바뀌면 새로', () => {
  const day = '2026-12-24';
  let r = mergeFlash([], [{ title: '[특징주] 한컴위드 급등', pubAt: T0, link: 'a' }, { title: '코스피 시황', pubAt: T0 }], idx, T0 + 60_000, day);
  assert.equal(r.matched, 1);
  assert.deepEqual(r.signals.map((s) => [s.symbol, s.tone, s.strength]), [['054920', 'good', 1]]);
  r = mergeFlash(r.signals, [{ title: '한컴위드, 공공기관 공급계약 체결', pubAt: T0 + 5 * 60_000 }], idx, T0 + 6 * 60_000, day);
  assert.equal(r.signals[0].strength, 3);
  assert.equal(r.signals[0].pubAt, T0, '첫 보도 시각 유지');
  assert.equal(r.signals[0].count, 2);
  r = mergeFlash(r.signals, [{ title: '한컴위드, 전환사채 발행 결정', pubAt: T0 + 9 * 60_000 }], idx, T0 + 10 * 60_000, day);
  assert.equal(r.signals[0].tone, 'bad');
  assert.match(r.signals[0].badTitle, /전환사채/);
  r = mergeFlash(r.signals, [], idx, T0 + 86_400_000, '2026-12-25');
  assert.equal(r.signals.length, 0);
});
