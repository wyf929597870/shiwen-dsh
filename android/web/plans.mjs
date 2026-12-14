export async function phonePlans(local, libraryId, method, args) {
  const perform = async (method, args = {}) => (await local('workspacePlans', { method, args })).result;
  if (method === 'planResolve') return perform(args.method, args);
  const name = method.slice('shiwen_plan_'.length);
  if (['update', 'progress'].includes(name)) return perform('queue', { operation: { method: name, args } });
  const state = await perform('read');
  if (!state.supported)
    return { libraryId, items: [], notice: '当前节点尚不支持计划，请连接新版桌面端并同步' };
  const { years, timeZone, pending, conflict, syncedAt } = state;
  const currentMonth = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    timeZone,
  }).format(new Date());
  const localChange = pending?.[0]?.operation?.args;
  const entity = localChange?.operations?.[0]?.key || localChange?.action?.itemKey;
  const remote = years[localChange?.year];
  const remoteConflict =
    conflict &&
    (remote?.months.flatMap((m) => m.items).find((i) => i.key === entity) ||
      remote?.goals.find((g) => g.key === localChange?.action?.goalKey));
  if (name === 'list')
    return {
      libraryId,
      timeZone,
      currentMonth,
      pending,
      conflict,
      remoteConflict,
      items: Object.values(years).map(({ year, theme, revision }) => ({ year, theme, revision })),
      notice:
        '上次同步 ' +
        new Date(syncedAt).toLocaleString() +
        (pending.length ? ' · 待同步 ' + pending.length : ''),
    };
  const y = years[args.year];
  if (!y) return { exists: false, libraryId, year: args.year, revision: null };
  if (args.revision && args.revision !== y.revision) throw Error('同步版本已变化，请刷新');
  const base = { exists: true, libraryId, year: y.year, revision: y.revision, statsVersion: y.statsVersion };
  const month = y.months.find((m) => m.month === (args.month || currentMonth));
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
        items: y.evidence[args.goalKey ? 'goal:' + args.goalKey : 'item:' + args.itemKey] || [],
      };
    default:
      throw Error('手机仅支持查看与进度调整');
  }
}
