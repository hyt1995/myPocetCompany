// 월요일 경제 브리핑 지시문 (취재 4종 · 집필 3부 · 팀장 검수).
// 매 호출마다 AI 에게 보내므로 짧고 분명하게. 글 모양은 assemble.js 의 장 번호와 맞춘다.

import { chapterHeading } from './assemble.js';

// ── 취재 (Haiku + 웹 검색) : JSON 만 낸다 ─────────────────────

export const COLLECT_SYSTEM = `너는 경제 뉴스 취재 보조다. 웹 검색 결과에 있는 사실만 JSON 으로 낸다.
- 기억·추측으로 쓰지 않는다. 의견·전망을 쓰지 않는다.
- 모든 항목의 url 은 실제로 검색해서 본 페이지 주소를 그대로 넣는다. 없으면 그 항목을 빼라.
- date 는 사건이 일어난 날(YYYY-MM-DD). 기사 날짜가 아니라 사건 날짜.
- 한국어로 쓴다. 해외 자료는 영어·일본어로 검색해도 된다.
- 검색 사이사이에 설명·생각·중간 정리를 쓰지 않는다 (글자 수 한도를 아끼려고). 검색이 끝나면 JSON 하나만.
- 항목은 짧게: what·cause 는 한 문장(80자 안), why·moneyWhy 는 60자 안.
- 마지막에 \`\`\`json 블록 하나만 낸다. 그 밖의 말은 쓰지 않는다.`;

const EVENT_SHAPE = `{"topic":"…","date":"YYYY-MM-DD","title":"한 줄 제목","what":"무슨 일 (사실 1~2문장)","market":"영향받은 시장·자산","move":"숫자로 된 변화 (예: 코스피 -2.1%)","cause":"기사가 말한 원인","url":"출처 주소"}`;

export const TOPICS = [
  {
    id: 'markets',
    maxUses: 6,
    prompt: ({ period }) => `기간: ${period.from} ~ ${period.to} (한국 시간).
이 기간의 증시를 취재하라.
1) 지수의 기간 마지막 거래일 종가와 주간 등락률: 코스피, 코스닥, S&P500, 나스닥, 다우, 닛케이225, 상해종합
2) 시장을 크게 움직인 사건 4~6개 (무슨 일 → 어느 지수·종목이 얼마나 → 기사가 말한 원인)
3) 많이 오르거나 내린 업종·테마 3~6개와 이유 (해외 판매와 관련된 소비재·수출주가 움직였으면 포함)
JSON: {"indices":[{"name":"코스피","close":2650.3,"changePct":-1.2,"date":"YYYY-MM-DD","url":"…"}],
"events":[${EVENT_SHAPE}],
"sectors":[{"name":"반도체","move":"+5.2%","why":"…","url":"…"}]}`,
  },
  {
    id: 'macro',
    maxUses: 5,
    prompt: ({ period, next }) => `기간: ${period.from} ~ ${period.to} (한국 시간).
1) 이 기간의 정치·경제·정책 사건 4~6개: 금리·물가·고용 지표, 중앙은행, 관세·무역, 한국·미국·중국·일본 정치. 시장 반응이 기사에 있으면 move 에.
2) 다음 주(${next.from} ~ ${next.to}) 예정된 큰 일정: 경제지표 발표, 중앙은행 회의, 큰 기업 실적, 정책 일정.
JSON: {"events":[${EVENT_SHAPE}],
"calendar":[{"date":"YYYY-MM-DD","event":"미국 11월 소비자물가 발표","country":"미국","url":"…"}]}`,
  },
  {
    id: 'crypto_overseas',
    maxUses: 5,
    prompt: ({ period }) => `기간: ${period.from} ~ ${period.to} (한국 시간).
1) 코인 시장 사건 2~4개 (topic:"crypto"): 비트코인·이더리움을 움직인 원인 (ETF 자금, 규제, 거시, 대형 거래소 소식).
2) 해외 판매 관련 사건 2~4개 (topic:"overseas"): 품목을 가리지 않는 한국 상품 수출·해외 판매 흐름, 일본·동남아·중국·미국 쇼핑몰(아마존, Qoo10, Shopee, TikTok Shop 등) 정책·수수료, 관세·통관·나라별 인증 규정 변화.
JSON: {"events":[${EVENT_SHAPE}]}`,
  },
  {
    id: 'keywords',
    maxUses: 6,
    prompt: ({ period, trendsTop }) =>
      trendsTop.length
        ? `기간: ${period.from} ~ ${period.to}. 아래는 이 기간 구글 트렌드 한국 급상승 검색어와, 구글이 붙여 준 관련 기사다.
검색어마다 "왜 떴나"를 한 줄로 쓰고, 분류(경제·정치·연예·스포츠·쇼핑·생활·기술·사건 중 하나)와 돈 냄새(상·중·하: 사람들이 이 관심 때문에 돈을 쓰는지)를 매겨라.
관련 기사로 이유가 분명하면 그 기사 url 을 쓰고, 불분명할 때만 검색하라.
${trendsTop.map((t) => `${t.rank}. ${t.title} (검색량 ${t.trafficLabel || '?'}) — ${(t.news || []).map((n) => `${n.title} <${n.url}>`).join(' / ') || '관련 기사 없음'}`).join('\n')}
JSON: {"keywords":[{"keyword":"(위 검색어 그대로)","why":"…","category":"…","money":"상|중|하","moneyWhy":"누가 무엇에 돈을 쓰나 (상·중일 때)","url":"…"}]}`
        : `기간: ${period.from} ~ ${period.to}. 이 기간 한국에서 가장 많이 검색되고 화제가 된 검색어·이슈 20개를 찾아라 (뉴스 랭킹, 검색어 순위 기사, 포털 화제 기사).
검색어마다 "왜 떴나" 한 줄, 분류(경제·정치·연예·스포츠·쇼핑·생활·기술·사건), 돈 냄새(상·중·하)를 매겨라. 화제성이 큰 순서로.
JSON: {"keywords":[{"keyword":"…","why":"…","category":"…","money":"상|중|하","moneyWhy":"…","url":"…"}]}`,
  },
];

// ── 집필 (직원 모델) ─────────────────────────────────────────

export const BRIEFING_RULES = `[월요일 경제 브리핑 작성 규칙]
- 회사 공식 보고서다. 대표와 전 직원이 사업 판단과 시장 공부에 쓴다. 자세하되 군더더기는 없게.
- 숫자는 [자료]에 있는 것만 쓰고 출처 번호([B3], [P1])를 그대로 붙인다. 자료에 없는 숫자는 쓰지 않는다.
- 작업 사정(자료를 못 봤다, 기간 밖이라 뺐다, 검색이 안 됐다 등)은 본문에 절대 쓰지 않는다. 자료가 없는 항목은 그냥 다루지 않는다.
- 군더더기 금지: 인사, 앞 내용 되풀이, "참고로", "~할 수 있습니다" 같은 빈말. 한 문장에 주장 하나.
- 기사가 말한 원인은 출처로, 너의 해석이면 문장 끝에 (해석).
- 매수·매도 지시와 목표가는 쓰지 않는다. 사실, 원리, 볼 신호까지만.
- 원리 설명은 경제 공부가 되게 정확하고 쉽게: 원인 → 연결 고리 → 결과.
- 회사 사정: 투자운영사업부는 국내 주식과 업비트 코인 매매(모의 → 실전)를 운영한다. 신사업팀은 국내와 해외(일본·동남아·중국·미국) 판매·사업 기회를 찾는다 (교육·레슨 제외, 월 100만 원 목표).
- 지정된 장 제목을 정확히 그대로 쓴다. 다른 장은 쓰지 않는다.`;

const fixNote = (fix) => (fix ? `\n\n[팀장 반려 사유 — 반드시 고쳐라]\n${fix}` : '');

export function partA({ fix }) {
  return `이번에 쓸 장: ${chapterHeading(2)} / ${chapterHeading(3)} / ${chapterHeading(4)}

${chapterHeading(2)}
- 사건 5~7개, 중요한 순서. 사건마다:
### (제목)
- 무슨 일: 날짜와 사실 [출처]
- 시장 반응: 어느 시장·자산이 얼마나 (1장 성적표 숫자나 기사 숫자) [출처]
- 왜: 원리 2~3문장 (원인 → 연결 고리 → 결과)
- 앞으로 볼 신호: 이 흐름이 이어지는지 판단할 지표·사건 1~2개
- 사건 하나에 600자 안.

${chapterHeading(3)}
- 오른 업종·테마와 내린 업종·테마, 각각 이유 [출처]. 해외 판매와 관련된 소비재·수출주가 있으면 따로 표시.

${chapterHeading(4)}
- 비트코인·이더리움 주간 흐름 (1장 숫자), 원인 [출처], 김치 프리미엄의 뜻과 이번 주 값, 주간 변동폭(고점·저점 차이 %).
- "이번 주 코인 시장 성격" 2~3줄: 추세·변동성·심리 (투자운영사업부 참고용 사실과 해석, 매매 지시 아님).${fixNote(fix)}`;
}

export function partB({ fix }) {
  return `이번에 쓸 장: ${chapterHeading(5)} / ${chapterHeading(6)} / ${chapterHeading(7)} / ${chapterHeading(8)}

${chapterHeading(5)}
- 정치·정책·규제 사건마다: 무슨 일 [출처] → 시장·업계 영향 → "우리 사업 영향:" 한 줄.

${chapterHeading(6)}
- 검색어 표는 프로그램이 장 첫머리에 넣는다. 너는 표 아래 글만 쓴다:
### 검색어에서 읽은 이번 주 흐름
- 흐름 3개: 어떤 검색어들이 묶이는지 → 사람들의 관심·불안·소비가 어디로 갔는지.
### 신사업팀 탐색 후보
- 돈 냄새 '상'·'중' 검색어 중 사업으로 이어질 만한 것 1~3개: 누가 무엇에 돈을 쓰는지, 다음 주 시장 탐색에서 확인할 것.

${chapterHeading(7)}
- 환율 변화가 해외 판매에 주는 영향: 엔·위안·바트 주간 변화(1장 숫자)를 원화 환산 매출로 풀어서 (예: 엔화 2% 약세 → 일본 판매 원화 매출 약 2% 감소 (해석)).
- 쇼핑몰·플랫폼·관세·규제·수출 사건 [출처] → 판매자에게 주는 의미.

${chapterHeading(8)}
- 이번 주 사건에 나온 경제 개념 2~3개. 개념마다:
### (개념)
- 뜻: 쉬운 말 2문장
- 이번 주 사례: 이번 주 어느 사건에서 어떻게 작동했나
- 다음에 이런 뉴스를 보면: 어떻게 읽으면 되는지 1~2줄${fixNote(fix)}`;
}

export function partC({ fix, lastWeekPlan }) {
  return `이번에 쓸 장: ${chapterHeading(0)} / ${chapterHeading(9)} / ${chapterHeading(10)} / ${chapterHeading(11)}
[자료]에는 팀원이 쓴 2~8장 초안도 들어 있다. 그 내용과 맞게 쓴다.

${chapterHeading(0)}
- 핵심 판단 5줄 (번호 목록). 한 줄에 사실 + 의미.
- "지금 시장 국면": 위험 선호 / 위험 회피 / 혼조 중 하나와 근거 2개.

${chapterHeading(9)}
${lastWeekPlan ? `- 지난주 브리핑의 "다음 주 일정과 시나리오"를 이번 주 실제 결과와 비교: 무엇이 맞았고 틀렸나, 틀렸다면 왜. 표로.\n[지난주 계획]\n${lastWeekPlan}` : '- 지난주 브리핑이 없다. 이 장은 "지난주 브리핑 없음 — 다음 주부터 복기합니다" 한 줄만 쓴다.'}

${chapterHeading(10)}
- 표: | 날짜 | 일정 | 예상보다 높게·좋게 나오면 | 낮게·나쁘게 나오면 |  (일정은 [자료]의 calendar 에 있는 것만 [출처])
- 표 아래 "다음 주 가장 중요한 한 가지"와 이유.

${chapterHeading(11)}
- 투자운영사업부: 이번 주 시장이 코인 자동매매에 주는 의미, 점검할 것 (예: 변동성 커짐 → 손절 폭·모의 성과 점검). 매매 지시 아님.
- 신사업팀: 다음 주 시장 탐색에서 볼 것, 해외 판매에 유리·불리해진 점.
- "대표 결정이 필요한 것" 0~2개 (예/아니오로 답할 수 있게).${fixNote(fix)}`;
}

// ── 팀장 검수 (100점) ───────────────────────────────────────

export const REVIEW_ITEMS = [
  { id: 'events', label: '사건마다 원인 → 결과 → 원리가 있다', points: 20 },
  { id: 'numbers', label: '숫자마다 출처가 있고 [출처 없음]이 없다', points: 15 },
  { id: 'company', label: '회사에 주는 의미·제안이 구체적이다', points: 15 },
  { id: 'clean', label: '작업 사정·군더더기·되풀이가 없다', points: 15 },
  { id: 'market', label: '시장 성적표와 코인 장이 충실하다', points: 10 },
  { id: 'keywords', label: '핫 검색어 흐름과 사업 후보가 의미 있다', points: 10 },
  { id: 'concepts', label: '개념 정리가 정확하고 쉽다', points: 10 },
  { id: 'scenarios', label: '다음 주 시나리오가 구체적이다', points: 5 },
];
export const PASS_SCORE = 80;

export function reviewPrompt() {
  return `[이번 일] 팀원이 쓴 월요일 경제 브리핑을 팀장으로서 채점한다. 대표가 읽을 수준인지가 기준이다. 후하게 주지 않는다.
[채점표 — 항목별 점수]
${REVIEW_ITEMS.map((i) => `- ${i.id} (${i.points}점): ${i.label}`).join('\n')}
[고칠 곳] 감점이 큰 부분이 어느 파트인지 정해서 고칠 지시를 쓴다:
- A = 2·3·4장, B = 5·6·7·8장, C = 0·9·10·11장 (1장 표와 6장 표는 프로그램이 만들므로 지시하지 않는다)
JSON 만 낸다:
{"scores":{"events":0,"numbers":0,"company":0,"clean":0,"market":0,"keywords":0,"concepts":0,"scenarios":0},
"summary":"한 줄 총평",
"fix":{"A":"A 파트를 이렇게 고쳐라 (고칠 필요 없으면 빈 문자열)","B":"","C":""}}`;
}

export function scoreOf(review) {
  if (!review?.scores) return null;
  let total = 0;
  for (const item of REVIEW_ITEMS) {
    const v = Number(review.scores[item.id]);
    total += Number.isFinite(v) ? Math.max(0, Math.min(item.points, v)) : 0;
  }
  return total;
}
