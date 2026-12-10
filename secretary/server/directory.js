// 비서가 명령을 전달할 수 있는 부서와 직원 목록, 부서별 전달 방법.
//
// - 공용 직원 부서(lib/departments.js 에서 ownModule 이 아닌 부서, 예: 투자운영사업부)는 자동으로 연결된다.
//   전달 = 직원 화면의 업무 채팅과 같은 함수(runMemberTask). 대화·결과물·확인 카드가 그 직원 화면에도 남는다.
// - 자기 모듈이 있는 부서(ownModule)는 아래 OWN_MODULE_ADAPTERS 에 연결한 것만 쓴다 (그 모듈의 공개 입구로).
//   새 모듈 부서를 연결하려면 그 모듈에 공개 입구를 만들고 여기에 한 줄 추가한다.

import { askMarketingMember, departments, listMarketingTeam, listMembers, runMemberTask } from '../core/server';

const RELAY_PREFIX = '[비서 전달] ';

const OWN_MODULE_ADAPTERS = {
  marketing: {
    async members() {
      const team = await listMarketingTeam();
      return team.map((m) => ({ id: m.id, name: m.name, title: m.title, role: m.role }));
    },
    async send(memberId, instruction) {
      const r = await askMarketingMember(memberId, instruction);
      return { reply: r.reply, sources: r.sources, costUsd: r.costUsd, model: r.model, link: r.link };
    },
  },
};

function sharedAdapter(dept) {
  return {
    async members() {
      const list = await listMembers(dept.id);
      return list.map((m) => ({ id: m.id, name: m.name, title: '', role: m.method || m.role }));
    },
    async send(memberId, instruction) {
      const r = await runMemberTask(memberId, `${RELAY_PREFIX}${instruction}`, { purpose: 'secretary-relay' });
      const cards = r.proposals?.length || 0;
      return {
        reply: cards ? `${r.reply}\n\n(확인 카드 ${cards}개 — 직원 화면에서 [실행]을 눌러야 실행돼요)` : r.reply,
        sources: [],
        costUsd: r.costUsd,
        model: r.model,
        link: `/dept/${dept.id}/${memberId}`,
      };
    },
  };
}

function adapterFor(dept) {
  if (dept.id === 'secretary') return null;
  if (dept.ownModule) return OWN_MODULE_ADAPTERS[dept.id] || null;
  return sharedAdapter(dept);
}

// [{ id, name, members: [...], send }] — 직원 목록을 못 읽은 부서는 빼고 errors 에 적는다.
export async function loadDirectory() {
  const errors = [];
  const list = await Promise.all(
    departments.map(async (dept) => {
      const adapter = adapterFor(dept);
      if (!adapter) return null;
      try {
        const members = await adapter.members();
        if (!members.length) return null;
        return { id: dept.id, name: dept.name, members, send: adapter.send };
      } catch (err) {
        errors.push(`${dept.name}: ${err.message}`);
        return null;
      }
    }),
  );
  return { directory: list.filter(Boolean), errors };
}
