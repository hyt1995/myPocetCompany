// 뉴스 속보 (2026-12-23): 장중 몇 분마다 속보형 검색어를 최신순으로 검색 → 처음 본 기사만 종목·호재/악재로 나눠 mpc_mw_latest/news 에 쓴다.
// 순수 계산은 ../../newsflash.mjs. 종목 이름표는 DART 고유번호 파일(py/corp_names.py, 하루 1번, 파일로 보관).
// 쓰기: 새 신호가 생겼을 때만 문서 1개 (하루 최대 ~130번). 읽기 없음.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dedupeNews, normalizeNews } from '../../compute.mjs';
import { FLASH_DOC, FLASH_KEYWORDS, FLASH_PER_QUERY, mergeFlash, nameIndex } from '../../newsflash.mjs';
import { config } from './config.js';
import { search } from './news.js';

const KST = 9 * 3600_000;
const kstDate = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const keyOf = (it) => (it.originalLink || it.link || '') + '|' + it.title.replace(/\s+/g, '').slice(0, 40);

function runPy(file, timeoutMs = 120_000) {
  return new Promise((ok) => {
    execFile(config.python, [resolve(config.root, 'py', file)], { timeout: timeoutMs, maxBuffer: 50 * 1024 * 1024, env: process.env }, (err, stdout, stderr) => {
      try {
        ok(JSON.parse(String(stdout).trim().split('\n').pop()));
      } catch {
        ok({ ok: false, error: (stderr || err?.message || '결과 없음').slice(-300) });
      }
    });
  });
}

export class FlashNews {
  constructor({ save, log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
    Object.assign(this, { save, log, sleep, now });
    this.date = null;
    this.seen = new Set();
    this.signals = [];
    this.index = [];
    this.indexDate = null;
    this.extraNames = new Map(); // 현황판 순위에서 본 이름 (DART 이름표가 없을 때 대신)
    this.stats = null;
  }

  // 현황판 순위·후보 이름도 이름표에 더한다 (DART 키가 없어도 최소한 움직이는 종목은 찾게)
  addNames(pairs) {
    for (const [code, name] of pairs) if (code && name) this.extraNames.set(String(code), String(name));
  }

  async loadIndex() {
    const today = kstDate(this.now());
    if (this.indexDate === today && this.index.length) return;
    const file = resolve(config.dataDir, 'corp_names.json');
    let pairs = null;
    try {
      if (existsSync(file)) {
        const d = JSON.parse(readFileSync(file, 'utf8'));
        if (d.date === today && Array.isArray(d.names)) pairs = d.names;
      }
    } catch {}
    if (!pairs) {
      const r = await runPy('corp_names.py');
      if (r.ok && r.names?.length) {
        pairs = r.names;
        mkdirSync(config.dataDir, { recursive: true });
        writeFileSync(file, JSON.stringify({ date: today, names: pairs }));
        this.log(`[속보] 종목 이름표 ${pairs.length}개 (DART)`);
      } else {
        this.log(`[속보] DART 이름표 실패 → 현황판 순위 이름만 씀: ${r.error || ''}`);
        pairs = [];
      }
    }
    this.index = nameIndex([...pairs, ...this.extraNames.entries()]);
    this.indexDate = today;
  }

  async cycle(keywords = FLASH_KEYWORDS) {
    const nowMs = this.now();
    const date = kstDate(nowMs);
    if (date !== this.date) Object.assign(this, { date, seen: new Set(), signals: [] });
    await this.loadIndex();
    const fresh = [];
    const errors = [];
    for (const q of keywords) {
      try {
        for (const it of dedupeNews(normalizeNews(await search(q, FLASH_PER_QUERY), q))) {
          const k = keyOf(it);
          if (this.seen.has(k)) continue;
          this.seen.add(k);
          // 오늘 기사만 (어제 저녁 기사는 이미 늦음 — 장 전 08:30 이후 첫 검색은 전날 16시 이후 것까지)
          if (it.pubAt && kstDate(it.pubAt) !== date && nowMs - it.pubAt > 17 * 3600_000) continue;
          fresh.push(it);
        }
      } catch (err) {
        errors.push(`${q}: ${String(err.message).slice(0, 120)}`);
      }
      await this.sleep(200);
    }
    const before = JSON.stringify(this.signals.map((s) => [s.symbol, s.tone, s.strength, s.pubAt]));
    const { signals, matched } = mergeFlash(this.signals, fresh, this.index, nowMs, date);
    this.signals = signals;
    this.stats = { at: nowMs, queries: keywords.length, fresh: fresh.length, matched, names: this.index.length, errors: errors.slice(0, 5) };
    const changed = JSON.stringify(signals.map((s) => [s.symbol, s.tone, s.strength, s.pubAt])) !== before;
    if (changed) await this.save(FLASH_DOC, { date, signals, stats: this.stats });
    return { changed, ...this.stats };
  }
}
