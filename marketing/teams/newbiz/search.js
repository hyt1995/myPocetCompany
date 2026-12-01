// 웹 검색 + 정리 (서버). 신사업팀의 자료 모으기(시장 탐색·심층 조사·월요일 브리핑 취재)가 모두 이걸 쓴다.
//
// 문제: 싼 모델(Haiku)이 검색만 여러 번 하고 정리 글을 한 줄도 안 쓰고 끝나는 경우가 있다.
//       → 그러면 글쓰기 단계가 "먼저 자료를 모아 주세요"로 멈췄다.
// 또 하나: 답이 길어 글자 수 한도(max_tokens)에 걸려 JSON 이 잘리면, 한도를 늘려서 정리만 다시 시킨다.
// 해결: 첫 답에 쓸 만한 글이 없으면, 이미 본 검색 결과를 그대로 돌려주며 "더 검색하지 말고 지금 정리해서 써라"를
//       한 번 더 부른다 (도구 사용 금지). 검색을 다시 하지 않으니 검색 비용은 안 늘고, 입력 토큰만 조금 든다.
//       그래도 없으면 원인(멈춘 이유·검색 횟수)을 담아 실패를 알린다. 빈 자료로는 다음 단계로 넘어가지 않는다.

import { callClaude, httpError, MODELS, webSearchTool } from '../../core/server';

const FOLLOW_UP = '검색은 끝났다. 더 검색하지 말고, 지금까지 본 검색 결과만으로 처음 지시한 형식의 답을 지금 끝까지 써라. 설명 없이 형식만, 항목마다 짧게.';
const MAX_FOLLOW_TOKENS = 12_000;

// 멈춘 이유를 사람 말로
const STOP_REASONS = {
  max_tokens: '답이 길어서 글자 수 한도에 걸려 잘림',
  pause_turn: '검색이 길어져 중간에 멈춤',
  end_turn: '정리 글 없이 끝남',
  refusal: '답을 거절함',
};
const stopText = (r) => STOP_REASONS[r] || r || '알 수 없음';

export async function searchAndWrite({ purpose, memberId, system, prompt, maxUses, maxTokens = 8000, isUsable }) {
  const tools = [webSearchTool({ maxUses })];
  const first = await callClaude({
    department: 'marketing',
    memberId,
    purpose,
    model: MODELS.cheap,
    system,
    messages: [{ role: 'user', content: prompt }],
    maxTokens,
    tools,
  });
  const ok = (r) => Boolean(r?.reply?.trim()) && (!isUsable || isUsable(r.reply));
  if (ok(first)) return { ...first, retried: false };

  let follow = null;
  let followError = null;
  if (first.sources.length) {
    try {
      follow = await callClaude({
        department: 'marketing',
        memberId,
        purpose: `${purpose}:정리`,
        model: MODELS.cheap,
        system,
        messages: [
          { role: 'user', content: prompt },
          { role: 'assistant', content: first.content },
          { role: 'user', content: FOLLOW_UP },
        ],
        // 잘려서 실패했으면 한도를 1.5배로 (Haiku 출력은 100만 토큰에 $0.5 라 1만 토큰도 약 0.5센트)
        maxTokens: first.stopReason === 'max_tokens' ? Math.min(Math.round(maxTokens * 1.5), MAX_FOLLOW_TOKENS) : maxTokens,
        tools,
        toolChoice: { type: 'none' },
      });
    } catch (err) {
      if (err.status === 429) throw err; // 하루 비용 한도
      followError = err.message;
    }
  }
  if (follow && ok(follow)) {
    return {
      ...follow,
      content: [...first.content, ...follow.content],
      sources: first.sources,
      searches: first.searches,
      costUsd: (first.costUsd || 0) + (follow.costUsd || 0),
      retried: true,
    };
  }
  const why = [
    `검색 ${first.searches}번`,
    `출처 ${first.sources.length}개`,
    `멈춘 이유: ${stopText(first.stopReason)}`,
    followError ? `정리 재시도 실패: ${followError}` : follow ? `정리 재시도도 실패 (${stopText(follow.stopReason)})` : '',
  ].filter(Boolean);
  throw httpError(502, `자료를 정리하지 못했어요 (${why.join(' · ')}). 잠시 뒤 다시 눌러 주세요.`);
}
