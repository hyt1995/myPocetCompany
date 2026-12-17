// 하루 뉴스 장부 (수집기 메모리, 날이 바뀌면 새로). 장중 10분 빠른 갱신에서 같은 검색·같은 본문을 되풀이하지 않게 한다.
// - 검색: 후보 종목은 refreshMs 안에 검색했으면 건너뜀 (새로 후보가 된 종목은 바로). 설정 검색어는 전체 갱신 때만.
// - 기사: 처음 본 시각(seenAt) 기록, 본문은 한 번만 시도 (성공·실패를 언론사별로 센다).
// 네트워크 함수(search, readBody)는 밖에서 넣는다 → 테스트에서 가짜로 돌린다 (marketwatch/test).

import { bodyStatsSummary, dedupeNews, newsHost, normalizeNews, tallyBody } from '../../compute.mjs';

const KST = 9 * 3600_000;
const kstDate = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const keyOf = (it) => (it.originalLink || it.link || '') + '|' + it.title.replace(/\s+/g, '').slice(0, 40);
const MAX_ITEMS = 2000;

export class NewsBook {
  constructor({ search, readBody, sleep = async () => {}, now = Date.now, maxQueries = Infinity }) {
    Object.assign(this, { search, readBody, sleep, now, maxQueries });
    this.reset(now());
  }

  reset(nowMs) {
    this.date = kstDate(nowMs);
    this.searched = new Map(); // query → 마지막 검색 시각
    this.items = new Map(); // key → 기사 (seenAt, body, bodyTried)
    this.bodyStats = null;
  }

  // plan: { keywords, subjects: [{query, about}], perQuery, bodyFetch, refreshMs, includeKeywords }
  async collect(plan, errors) {
    const nowMs = this.now();
    if (kstDate(nowMs) !== this.date) this.reset(nowMs);
    const { keywords = [], subjects = [], perQuery = 8, bodyFetch = 0, refreshMs = 0, includeKeywords = true } = plan;
    const current = [...subjects.map((s) => ({ query: s.query, about: s.about })), ...keywords.map((k) => ({ query: k, about: null }))];
    const due = current
      .filter((q) => {
        const last = this.searched.get(q.query);
        if (!last) return true;
        if (q.about == null) return includeKeywords;
        return nowMs - last >= refreshMs;
      })
      .slice(0, this.maxQueries);

    for (const q of due) {
      try {
        const got = normalizeNews(await this.search(q.query, perQuery), q.query);
        this.searched.set(q.query, nowMs);
        for (const it of dedupeNews(got)) {
          const k = keyOf(it);
          const old = this.items.get(k);
          // 같은 기사가 다른 검색어로 또 나오면 후보(about) 쪽을 남긴다
          if (old) {
            if (!old.about && q.about) Object.assign(old, { about: q.about, query: q.query });
            continue;
          }
          this.items.set(k, { ...it, about: q.about, seenAt: nowMs });
        }
      } catch (err) {
        errors.push({ where: `news:${q.query}`, message: String(err.message).slice(0, 200) });
      }
      await this.sleep(250);
    }
    if (this.items.size > MAX_ITEMS) {
      const keep = [...this.items.entries()].sort((a, b) => (b[1].seenAt || 0) - (a[1].seenAt || 0)).slice(0, MAX_ITEMS);
      this.items = new Map(keep);
    }

    // 이번에 보여 줄 기사: 지금 검색어(후보·설정 검색어)의 최신 perQuery 건씩
    const wanted = new Set(current.map((q) => q.query));
    const byQuery = new Map();
    for (const it of this.items.values()) {
      if (!wanted.has(it.query)) continue;
      if (!byQuery.has(it.query)) byQuery.set(it.query, []);
      byQuery.get(it.query).push(it);
    }
    const shown = [];
    for (const list of byQuery.values()) shown.push(...list.sort((a, b) => (b.pubAt || 0) - (a.pubAt || 0)).slice(0, perQuery));
    const deduped = dedupeNews(shown).sort((a, b) => (b.pubAt || 0) - (a.pubAt || 0)).slice(0, 120);

    // 본문: 아직 안 읽어 본 기사만, 후보 관련 먼저, 검색어마다 최신 1~2건
    const picks = [];
    const perQ = new Map();
    for (const it of [...deduped.filter((i) => i.about), ...deduped.filter((i) => !i.about)]) {
      if (picks.length >= bodyFetch) break;
      if (it.bodyTried) continue;
      const n = perQ.get(it.query) || 0;
      if (n >= (it.about ? 2 : 1)) continue;
      perQ.set(it.query, n + 1);
      picks.push(it);
    }
    for (const it of picks) {
      it.bodyTried = true;
      const r = await this.readBody(it).catch((err) => ({ text: null, reason: err.reason || 'error', host: newsHost(it.originalLink || it.link) }));
      it.body = r.text || null;
      if (r.text) it.bodyFrom = r.host || null;
      this.bodyStats = tallyBody(this.bodyStats, r.host || newsHost(it.originalLink || it.link), r.text ? 'ok' : r.reason || 'short', nowMs);
      await this.sleep(300);
    }

    return {
      queries: current.map((q) => q.query),
      searched: due.length,
      items: deduped.map(({ bodyTried, ...rest }) => rest),
      bodyStats: bodyStatsSummary(this.bodyStats),
    };
  }
}
