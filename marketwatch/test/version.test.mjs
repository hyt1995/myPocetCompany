// 노트북 코드 버전 (2026-12-26): mpc-market 이 켤 때 git 커밋을 상태 문서에 쓰고, 개선 루프가 디지스트 맨 위에 보인다.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { config, gitHead } from '../collector/src/config.js';
import { collectorStatusOf } from '../laptop.mjs';

test('mpc-market 코드 버전: .git 에서 커밋 7자리, 상태 문서의 code 를 개선 루프에 넘긴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-githead-'));
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(dir, '.git', 'packed-refs'), '4335d93aa1b2c3d4e5f60718293a4b5c6d7e8f90 refs/heads/main\n');
  assert.equal(gitHead(dir), '4335d93');
  assert.ok(config.code === null || /^[0-9a-f]{7}$/.test(config.code));
  assert.equal(collectorStatusOf({ lastSeenAt: 1, code: 'abcdef1' }, 2).code, 'abcdef1');
  assert.equal(collectorStatusOf({ lastSeenAt: 1 }, 2).code, null);
});
