// POST /api/secretary — 첫 화면 조직도 비서 카드의 빠른 질문 (components/SecretaryChat.jsx).
// 비밀번호를 본문(passcode)으로 받는다 (예전 방식 유지). 처리는 비서 화면과 같다 → 명령·결과표에도 남는다.

import { ClaudeError, isValidPasscode } from '../core/server';
import { runSecretaryTurn } from '../server/turn';

const MAX_INPUT_CHARS = 1000;

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: '요청 형식이 잘못됐어요.' }, { status: 400 });
  }
  if (!isValidPasscode(body?.passcode)) {
    return Response.json({ error: '비밀번호가 맞지 않아요.' }, { status: 401 });
  }
  const question = String(body?.message || '').trim().slice(0, MAX_INPUT_CHARS);
  if (!question) return Response.json({ error: '질문을 입력해 주세요.' }, { status: 400 });

  try {
    const command = await runSecretaryTurn(question, { source: 'home' });
    if (command.status === 'failed' && command.error) {
      return Response.json({ error: command.error, command }, { status: 502 });
    }
    return Response.json({ reply: command.reply, model: command.model, costUsd: command.costUsd, logged: true, command });
  } catch (err) {
    const status = err instanceof ClaudeError ? err.status : err.status || 500;
    return Response.json({ error: err.message || '알 수 없는 오류' }, { status });
  }
}
