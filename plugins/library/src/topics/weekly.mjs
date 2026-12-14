// A reserved UUID namespace keeps the Monday's theme addressable after sync or restore.
function weekId(week) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw Error('周日期无效');
  const date = new Date(week + 'T12:00:00Z');
  if (date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== week) throw Error('请选择周一');
  return 'b4dafd39-e262-4a66-a251-0000' + week.replaceAll('-', '');
}

export function weeklyTopics({db, api, save, mutation}) {
  function load(args) {
    if (args.expectedLibraryId !== api.themeContext().libraryId) throw Error('资料库已切换');
    const id = weekId(args.week);
    const exists = db.prepare('SELECT id FROM themes WHERE id=?').get(id);
    return {id, theme:exists ? api.themeRead({id}) : null};
  }
  return {
    themeWeekRead(args) {
      return {theme:load(args).theme};
    },
    themeWeekStart:args => db.transaction(() => {
      const {id, theme} = load(args);
      const title = args.title?.trim();
      if (!title || title.length > 200) throw Error('请输入主题标题（最多 200 字）');
      if (theme && theme.title !== title) throw Error('本周已有主题，请刷新查看');
      if (!theme) {
        if (db.prepare('SELECT count(*) n FROM themes').get().n >= 10000) throw Error('主题数量已达上限');
        const at = new Date().toISOString();
        db.prepare('INSERT INTO themes VALUES(?,?,?,?,?,?)').run(id,title,'',1,at,at);
      }
      return {id};
    })(),
    themeWeekWrite:args => mutation('weekly-writing', args, () => {
      const {theme} = load(args);
      if (!theme) throw Error('请先设定本周主题');
      let record;
      if (args.kind === 'idea') {
        if (typeof args.body !== 'string' || !args.body.trim() || args.body.length > 10000) throw Error('想法需在 1 到 10000 字之间');
        record = save({kind:'idea',title:args.body.trim().split('\n')[0].slice(0,120),body:args.body});
      } else {
        if (args.kind !== 'article' || !Array.isArray(args.members) || !args.members.length || args.members.length > 500) throw Error('请选择 1 到 500 条想法');
        const byId = new Map(theme.members.map(m => [m.id,m]));
        const selected = args.members.map(id => byId.get(id));
        if (selected.some(m => !m || m.sourceKind === 'article' || !['current','moved'].includes(m.location.status))) throw Error('所选原文已变化，请刷新后重新选择');
        record = save({kind:'article',title:theme.title,stage:'draft',body:selected.map(m => m.quote).join('\n\n'),
          sourceIds:[...new Set(selected.map(m => m.sourceRecordId))]});
      }
      api.themeMemberAdd({themeId:theme.id,revision:theme.revision,sourceRecordId:record.id,sourceRevision:record.revision,field:'body'}, {receiptOnly:true});
      return {id:record.id};
    })
  };
}
