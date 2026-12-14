import { planTools } from '../../integration/plans.mjs';
import { check, digest, validate, edit, canonical } from '../../plugins/library/src/plans/model.mjs';
import { progress, project, recordsFor } from '../../plugins/library/src/plans/progress.mjs';

// Older synchronized snapshots only carried evidence. Recover each active fact once.
export function planFacts(year) {
  if (year.facts) return year.facts;
  const facts = new Map();
  for (const entry of Object.values(year.evidence || {}).flat()) {
    if (entry.op && entry.id) {
      const { amount, sourceStatus, ...fact } = entry;
      facts.set(fact.id, fact);
    }
  }
  return [...facts.values()];
}

export async function localPlan(perform, state, libraryId, name, input) {
  const write = name !== 'read';
  const args = write ? planTools['shiwen_plan_' + name].schema.parse(input) : input;
  check(!args.expectedLibraryId || args.expectedLibraryId === libraryId, '资料库已切换');
  const year = args.year ?? args.plan.year;
  const old = state.years[year];
  const standalone = state.standalone;
  const create = name === 'preview' || name === 'create';
  if (create) {
    validate(args.plan);
    check(!args.plan.seedKey && !args.plan.sources.length, '请在手机创建普通计划，资料导入请使用电脑');
    const previewHash = digest({ libraryId, plan: args.plan });
    if (name === 'preview') return { status: old ? 'exists' : 'ready', previewHash, blockers: [] };
    check(!old && previewHash === args.previewHash, '年度计划已存在或预览已过期');
  } else {
    check(old?.plan, '未取得该年度计划');
    check(!args.revision || args.revision === old.revision, '计划已变化，请刷新后重试');
  }
  const plan = structuredClone(create ? args.plan : old.plan);
  const facts = create ? [] : structuredClone(planFacts(old));
  const revision = create ? 1 : old.revision + Number(write);
  if (name === 'update') edit(plan, facts, args.operations);
  if (name === 'read' || name === 'progress') {
    const data = await perform('records', { year, timeZone: plan.timeZone });
    const rows = recordsFor(plan, data.records);
    const byId = new Map(data.records.map((r) => [r.id, r]));
    const previous = new Map((old.sources || []).map((s) => [s.key, s]));
    const status = (s) => {
      const r = byId.get(s.id);
      if (!r && previous.has(s.key)) return previous.get(s.key);
      return {
        ...s,
        kind: r?.kind,
        currentRevision: r?.revision ?? null,
        status: !r ? 'missing' : s.revision === r.revision ? 'current' : 'changed',
      };
    };
    if (name === 'read') {
      const { evidence, ...view } = project(plan, facts, rows, status, revision);
      return { ...view, plan, evidence: Object.fromEntries(evidence) };
    }
    const before = canonical(facts);
    progress(plan, facts, args, rows, status);
    if (before === canonical(facts)) return { status: 'unchanged', revision: old.revision };
  }
  const snapshot = {
    year,
    revision,
    plan,
    theme: plan.theme,
    facts: facts.filter((f) => f.active),
    local: true,
    sources: old?.sources || [],
  };
  const opArgs = create ? { expectedLibraryId: libraryId, requestId: args.requestId, plan } : args;
  await perform('commit', { version: state.version, operation: { method: name, args: opArgs }, snapshot });
  return { status: standalone ? 'saved' : 'queued', year, revision, requestId: args.requestId };
}
