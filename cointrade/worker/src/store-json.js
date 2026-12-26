// JSON 파일 읽기·쓰기 (임시 파일에 쓰고 이름 바꾸기)
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const readJson = (path, dflt) => {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : dflt; } catch { return dflt; }
};
export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(data));
  renameSync(`${path}.tmp`, path);
}
