// AI 시장 분석: 수집기가 모은 숫자·뉴스·공시 + 퍼플렉시티(후보의 오늘 소식 본문) → Sonnet 이 테마·후보 이유·주의할 것.
// 하루 3번(크론) + [AI 분석 지금] 버튼. 결과는 mpc_mw_latest/brief, mpc_mw_briefs, 회사 게시판.

import { doc, setDoc } from 'firebase/firestore';
import { ANALYSIS_SYSTEM, briefMarkdown, buildAnalysisInput, parseBrief, perplexityQueries } from '../brief.mjs';
import { COLLECTIONS, kstParts } from '../protocol.mjs';
import { callClaude, httpError, MODELS, publishPost, requireDb } from '../core/server';
import { getLatest, getSettingsDoc } from './data';
import { searchPerplexity } from './perplexity';

export const MIN_GAP_MS = 2 * 3600_000; // 크론은 2시간 안에 다시 돌지 않는다

export async function analyzeMarket({ trigger = 'button' } = {}) {
  const [coin, stock, settingsDoc, prev] = await Promise.all([getLatest('coin'), getLatest('stock'), getSettingsDoc(), getLatest('brief')]);
  if (!coin && !stock) throw httpError(409, '아직 모은 자료가 없어요. 노트북 수집기(mpc-market)를 켜고 [지금 갱신]을 눌러 주세요.');
  if (trigger === 'cron' && prev?.at && Date.now() - prev.at < MIN_GAP_MS) return { skipped: '2시간 안에 분석한 결과가 있어요.' };

  const settings = settingsDoc.settings;
  const queries = perplexityQueries(coin, stock, settings.ai.perplexityQueries);
  const pplx = await searchPerplexity(queries, { purpose: 'market-analysis' });

  const { text, sources } = buildAnalysisInput({ coin, stock, pplx: pplx.groups, settings });
  const ai = await callClaude({
    department: 'investment',
    purpose: 'market-analysis',
    model: MODELS.smart,
    system: ANALYSIS_SYSTEM,
    messages: [{ role: 'user', content: `아래 재료로 오늘 시장을 분석해 JSON 으로 답해.\n\n${text}` }],
    maxTokens: 16000,
    // 숫자는 프로그램이 이미 계산했고 AI 는 해석만 → 앞쪽 '생각'을 끈다. 켜 두면 생각이 토큰 한도를 다 써서 JSON 이 잘렸다 (12/15~16).
    thinking: { type: 'between_tools' },
  });
  const brief = parseBrief(ai.reply, { coin, stock, sources });
  if (!brief) {
    const cut = ai.stopReason === 'max_tokens';
    console.error('[market] AI 분석 읽기 실패', { stopReason: ai.stopReason, length: String(ai.reply || '').length, head: String(ai.reply || '').slice(0, 200) });
    throw httpError(
      502,
      cut
        ? 'AI 분석 답이 너무 길어 중간에 잘렸어요 (글자 수 한도). 개발 담당에게 알려 주세요.'
        : `AI 분석 결과를 읽지 못했어요 (JSON 형식 아님, 끝난 이유: ${ai.stopReason || '모름'}). 다시 눌러 주세요.`,
    );
  }

  const now = Date.now();
  const { date, hour, minute } = kstParts(now);
  const meta = { coinMood: coin?.mood?.score ?? null, stockMood: stock?.mood?.score ?? null };
  const { body, cited } = briefMarkdown(brief, sources, meta);
  const record = {
    ...brief,
    ...meta,
    at: now,
    trigger,
    dataAt: { coin: coin?.at || null, stock: stock?.at || null },
    settingsVersion: settingsDoc.version || 0,
    sources: cited,
    perplexity: { queries, requests: pplx.requests, error: pplx.error },
    costUsd: Number(((ai.costUsd || 0) + pplx.costUsd).toFixed(4)),
  };
  const db = requireDb();
  const id = `${date}_${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
  await setDoc(doc(db, COLLECTIONS.briefs, id), record);
  await setDoc(doc(db, COLLECTIONS.latest, 'brief'), { ...record, id });

  let post = null;
  try {
    post = await publishPost({
      id: `market-brief-${date}`,
      kind: 'briefing',
      title: `시장 현황판 ${date} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      summary: brief.headline,
      body,
      sources: cited.map((s) => ({ ref: s.ref, url: s.url, title: s.title })),
      author: { department: '투자운영사업부', team: '시장조사', name: '시장 현황판' },
      link: '/market',
    });
  } catch (err) {
    console.error('[market] 게시판 올리기 실패:', err.message);
  }
  return { brief: { ...record, id }, post };
}
