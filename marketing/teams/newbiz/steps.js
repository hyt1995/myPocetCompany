// 신사업팀 주간 업무 단계. 화면과 서버가 같이 쓴다. (DB·외부 의존 없음)
//
// 순서: ① 월요일 경제 브리핑  ② 이번 주 시장 탐색  ③ 팀장 지시 (+ 사장님 지시)
//       ④ 심층 조사  ⑤ 회의 (최대 3라운드)  ⑥ 주간 보고서 (아이템이 없어도 매주)
// phases: collect = 웹 검색으로 자료 모으기 (Haiku), write = 직원이 글쓰기, turn = 회의 발언 1번

export const MAX_ROUNDS = 3;
// 사장님이 회의 중에 말하면 판정 뒤에도 한 라운드 더 한다. 그래도 전체는 이 라운드까지 (비용 상한)
export const MAX_MEETING_ROUNDS = MAX_ROUNDS + 2;

export const STEPS = [
  {
    id: 'briefing',
    label: '월요일 경제 브리핑',
    who: 'mkt-analyst',
    phases: ['advance'],
    needs: [],
    prefix: 'B',
    desc: '지난주 시장 성적표(환율·코인은 프로그램이 계산), 시장을 움직인 사건과 원리, 업종·코인·정책, 핫 검색어 TOP 20, 해외 판매, 개념 정리, 복기, 다음 주 시나리오, 회사 제안. 팀장 검수 80점 이상만 회사 게시판에 올라가요. (매주 월요일 아침 자동)',
  },
  {
    id: 'explore',
    label: '이번 주 시장 탐색',
    who: 'mkt-analyst',
    phases: ['collect', 'write'],
    needs: [],
    prefix: 'E',
    desc: '사람이 몰리고 돈이 오가는 곳(크몽·숨고·쓰레드, 일본·동남아·중국·미국 쇼핑몰)에서 이번 주 신호를 찾아요.',
  },
  {
    id: 'directive',
    label: '팀장 지시',
    who: 'mkt-lead',
    phases: ['write'],
    needs: ['explore'],
    desc: '팀장이 더 파 볼 신호를 고르고 질문을 정해요. 없으면 "이번 주는 넘어감". 사장님 지시도 같이 넣을 수 있고, 나온 지시를 사장님 말대로 고쳐서 다시 뽑을 수 있어요.',
  },
  {
    id: 'deep',
    label: '심층 조사',
    who: 'mkt-analyst',
    phases: ['collect', 'write'],
    needs: ['directive'],
    prefix: 'D',
    desc: '팀장 지시(사장님 수정까지 반영된 최신본)대로 가격·판매량·경쟁·수수료·규제를 더 모으고, 돈 흐름 표와 월 100만 원 계산을 해요.',
  },
  {
    id: 'meeting',
    label: '회의',
    who: 'team',
    phases: ['turn'],
    needs: ['explore'],
    desc: '기획자 제안 → 분석가 검증 → 팀장 판정. 반려면 다시 (최대 3라운드). 사장님도 언제든 멈추고 말할 수 있어요.',
  },
  {
    id: 'report',
    label: '주간 보고서',
    who: 'mkt-lead',
    phases: ['write'],
    needs: ['explore'],
    desc: '시장 흐름, 찾은 것/못 찾은 이유, 회의 결론, 사장님이 결정할 것. 회사 게시판에 올라가요.',
  },
];

export const VERDICTS = ['통과', '조건부', '반려', '아이템 없음'];
export const DIRECTIVE_DECISIONS = ['심층조사', '넘어감'];
export const OWNER_DECISIONS = { approve: '승인 (실험 시작)', hold: '보류', reject: '반려' };

export function findStep(id) {
  return STEPS.find((s) => s.id === id) || null;
}

// 단계를 지금 할 수 있는지. 안 되면 이유(문장), 되면 null.
export function blockedReason(stepId, week) {
  const step = findStep(stepId);
  if (!step) return '모르는 단계예요.';
  const steps = week?.steps || {};
  for (const need of step.needs) {
    if (steps[need]?.status !== 'done') return `먼저 '${findStep(need).label}'을(를) 끝내 주세요.`;
  }
  if (stepId === 'deep' && steps.directive?.decision === '넘어감') {
    return '팀장이 이번 주는 심층 조사 없이 넘어가기로 했어요. (팀장 지시를 다시 하면 바뀔 수 있어요)';
  }
  return null;
}

// 회의 다음 발언자. 끝났으면 null.
// 라운드: 기획자(planner) → 분석가(analyst) → 팀장(lead). 팀장이 '반려'하고 3라운드 전이면 다음 라운드.
// 사장님 발언(who: 'owner')은 순서를 바꾸지 않는다. 다만 팀장 판정 뒤에 사장님이 말하면 한 라운드 더 (MAX_MEETING_ROUNDS 까지).
export function nextSpeaker(meeting) {
  const turns = meeting?.turns || [];
  if (meeting?.status === 'done') return null;
  let lastAt = -1;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].who !== 'owner') {
      lastAt = i;
      break;
    }
  }
  const last = turns[lastAt];
  if (!last) return { round: 1, who: 'planner' };
  if (last.who === 'planner') return { round: last.round, who: 'analyst' };
  if (last.who === 'analyst') return { round: last.round, who: 'lead' };
  if (last.verdict === '반려' && last.round < MAX_ROUNDS) return { round: last.round + 1, who: 'planner' };
  const ownerAfter = turns.slice(lastAt + 1).some((t) => t.who === 'owner');
  if (ownerAfter && last.round < MAX_MEETING_ROUNDS) return { round: last.round + 1, who: 'planner' };
  return null;
}

// 사장님 발언이 들어갈 라운드 (화면 표시용): 팀장 판정 뒤면 다음 라운드
export function ownerRound(meeting) {
  const ai = (meeting?.turns || []).filter((t) => t.who !== 'owner');
  const last = ai[ai.length - 1];
  if (!last) return 1;
  return last.who === 'lead' ? last.round + 1 : last.round;
}

// 팀장 지시 + 사장님 지시(처음 지시와 수정 지시들)를 한 글로. 심층 조사·회의·보고서가 쓴다.
export function ownerNotesOf(directive) {
  const lines = [];
  if (directive?.ownerNote) lines.push(directive.ownerNote);
  for (const r of directive?.revisions || []) lines.push(`(수정 지시) ${r.note}`);
  return lines.join('\n');
}

// 월요일 브리핑(v2) 다음 단계. 끝났으면 null.
// data(시장 숫자) → collect(취재) → write(분석가 초안 2~8장) → lead(팀장 0·9~11장) → review(팀장 검수) → done | below(미달 보고)
// 단계를 잘게 나눈 이유: 한 번의 요청이 서버 시간 한도(300초) 안에 넉넉히 끝나게.
export const BRIEFING_STAGES = {
  data: '시장 숫자 모음',
  collected: '취재 끝 · 집필 전',
  drafted: '초안 끝 · 팀장 집필 전',
  written: '집필 끝 · 검수 전',
  insufficient: '자료 부족',
  below: '미달 보고 (게시 안 함)',
  done: '완료',
};

export function briefingNext(b) {
  if (!b || b.version !== 2) return 'data';
  switch (b.stage) {
    case undefined:
    case null:
      return 'data';
    case 'data':
      return 'collect';
    case 'insufficient':
      return (b.collectAttempts || 0) < 2 ? 'collect' : null;
    case 'collected':
      return 'write';
    case 'drafted':
      return 'lead';
    case 'written':
      return 'review';
    default:
      return null;
  }
}
