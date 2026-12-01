// 긴 글이 글자 수 한도(max_tokens)에 걸려 중간에 잘리면, 잘린 곳부터 이어 쓰게 한다. DB·외부 의존 없음 → 테스트 가능.
// call 은 callClaude (테스트에서는 가짜 함수). 이어 쓰기는 최대 rounds 번, 한 번에 continueTokens 까지.
// (Vercel 함수 한 번 = 최대 300초. 8천 토큰 + 이어쓰기 4천 토큰이면 그 안에 끝난다.) 그래도 잘리면 cut: true 로 알린다.

export const CONTINUE_PROMPT = '글이 글자 수 한도에 걸려 끊겼다. 끊긴 글자 바로 다음부터 이어서 끝까지 써라. 앞 내용을 반복하거나 설명을 붙이지 마라.';

export async function untilDone(call, args, { rounds = 1, continueTokens = 4000 } = {}) {
  let r = await call(args);
  let reply = r.reply || '';
  let costUsd = r.costUsd || 0;
  let outputTokens = r.usage?.output_tokens || 0;
  let continued = 0;
  while (r.stopReason === 'max_tokens' && continued < rounds && reply.trim()) {
    continued += 1;
    r = await call({
      ...args,
      purpose: `${args.purpose}:이어쓰기`,
      maxTokens: Math.min(args.maxTokens || continueTokens, continueTokens),
      messages: [
        ...args.messages,
        { role: 'assistant', content: reply.trimEnd() }, // 끝 공백이 있으면 API 가 거절한다
        { role: 'user', content: CONTINUE_PROMPT },
      ],
    });
    reply = joinParts(reply, r.reply || '');
    costUsd += r.costUsd || 0;
    outputTokens += r.usage?.output_tokens || 0;
  }
  return {
    reply,
    model: r.model,
    costUsd,
    outputTokens,
    continued,
    stopReason: r.stopReason,
    cut: r.stopReason === 'max_tokens',
  };
}

// 이어 쓴 글 붙이기. 보낼 때 앞 글 끝 공백을 지웠으므로, 그 공백(띄어쓰기·줄바꿈)을 되살려 붙인다.
export function joinParts(before, after) {
  const a = before.trimEnd();
  const trail = before.slice(a.length);
  if (trail && !/^\s/.test(after)) return a + (trail.includes('\n') ? '\n' : ' ') + after;
  return a + after;
}
