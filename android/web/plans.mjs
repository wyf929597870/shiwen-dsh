import { localPlan } from './local-plans.mjs';
export async function phonePlans(local, libraryId, method, args) {
  const perform = async (method, args = {}) => (await local('workspacePlans', { method, args })).result;
  if (method === 'planResolve') return perform(args.method, args);
  const name = method.slice('shiwen_plan_'.length);

  const state = await perform('read');
  if (state.standalone) {
    state.supported = true;
    state.timeZone ||= Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  if (!state.supported) {
    const status = await local('syncStatus');
    const retry = '请到「设置 → 资料库同步」手动同步。';
    const notice =
      status.role === 'standalone'
        ? '请先连接电脑资料库，再同步计划。'
        : status.syncRunning
          ? '正在同步资料库，完成后将显示计划。'
          : status.lastError
            ? (status.lastError.includes('NODE_RESPONSE_TOO_LARGE')
                ? '资料库同步中断，单页数据过大。'
                : '资料库同步失败，尚未取得计划。') + retry
            : state.unsupportedNode
              ? '当前节点尚不支持计划，请连接新版桌面端并同步'
              : '尚未同步计划。' + retry;
    return { libraryId, items: [], notice };
  }
  const { years, timeZone, pending, conflict, syncedAt } = state;
  const currentMonth = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    timeZone,
  }).format(new Date());
  const localChange = pending?.[0]?.operation?.args;
  const entity = localChange?.operations?.[0]?.key || localChange?.action?.itemKey;
  const remote = state.remoteConflict || years[localChange?.year];
  const remoteConflict =
    conflict &&
    (remote?.months?.flatMap((m) => m.items).find((i) => i.key === entity) ||
      remote?.goals?.find((g) => g.key === localChange?.action?.goalKey));
  if (name === 'list')
    return {
      libraryId,
      timeZone,
      currentMonth,
      pending,
      conflict,
      remoteConflict: remoteConflict || state.remoteConflict?.plan,
      remoteRevision: state.remoteConflict?.revision,
      standalone: state.standalone,
      canCreate: state.standalone || state.canCreate,
      items: Object.values(years).map(({ year, theme, revision }) => ({ year, theme, revision })),
      notice: state.standalone
        ? '仅本机 · 已保存在当前资料库'
        : '上次同步 ' +
          new Date(syncedAt).toLocaleString() +
          (pending.length ? ' · 待同步 ' + pending.length : ''),
    };
  if (['create', 'preview', 'update', 'progress'].includes(name)) {
    if (conflict) throw Error('请先处理计划同步冲突');
    if (['create', 'preview'].includes(name) && !state.standalone && !state.canCreate)
      throw Error('请更新桌面端并同步后再创建计划');
    return localPlan(perform, state, libraryId, name, args);
  }
  let y = years[args.year];
  if (!y) return { exists: false, libraryId, year: args.year, revision: null };
  if (args.revision && args.revision !== y.revision) throw Error('同步版本已变化，请刷新');
  if (args.view !== 'export' && y.plan && (state.standalone || y.local || (state.localRecords && y.facts)))
    y = await localPlan(perform, state, libraryId, 'read', args);
  const base = { exists: true, libraryId, year: y.year, revision: y.revision, statsVersion: y.statsVersion };
  const month = y.months?.find((m) => m.month === (args.month || currentMonth));
  switch (args.view) {
    case 'year':
      return { ...base, ...y };
    case 'month':
      return { ...base, ...month };
    case 'export':
      return { ...base, plan: y.plan };
    case 'home':
      return {
        ...base,
        total: month.items.length,
        completed: month.items.filter((i) => i.displayState === 'done').length,
        items: month.items
          .filter((i) => !['done', 'dropped'].includes(i.displayState))
          .sort((a, b) => Number(a.basis === 'suggested') - Number(b.basis === 'suggested'))
          .slice(0, 3),
      };
    case 'evidence':
      return {
        ...base,
        items: (y.evidence[args.goalKey ? 'goal:' + args.goalKey : 'item:' + args.itemKey] || []).filter(
          (e) => !args.month || e.month === args.month,
        ),
      };
    default:
      throw Error('手机仅支持查看与进度调整');
  }
}
