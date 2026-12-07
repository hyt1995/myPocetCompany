// 프로그램 실행. 셸을 거치지 않고 정해진 명령과 인자만 넘긴다 (명령어 끼워 넣기 불가).

import { execFile } from 'node:child_process';

export function run(cmd, args, { cwd, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, env: process.env }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '') + (error && error.killed ? '\n(시간 초과로 멈춤)' : error && typeof error.code !== 'number' ? `\n${error.message}` : ''),
      });
    });
  });
}
