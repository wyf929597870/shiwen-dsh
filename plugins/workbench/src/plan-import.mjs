export const metrics = {
  book: ['阅读', 'Books', '本'],
  essay: ['深度随笔', 'Published essays', '篇'],
  exercise: ['运动', 'Exercise days', '次'],
  freewrite: ['自由书写', 'Freewriting', '次'],
  reflection: ['独立读书札记', 'Reading essays', '篇'],
  inquiry: ['研究问题', 'Research questions', '个'],
  manual: ['手工计数', 'Manual count'],
  qualitative: ['定性目标', 'Qualitative'],
};
const patterns = {
  book: /读完|阅读|书籍/,
  essay: /随笔/,
  exercise: /运动|锻炼/,
  freewrite: /自由书写/,
  reflection: /札记|读书笔记/,
  inquiry: /研究|问题/,
};
export const newKey = () =>
  'k' +
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
export function extract(records, year) {
  const candidates = [],
    seen = new Map();
  function add(row) {
    const id = JSON.stringify([row.group, row.title, row.target]);
    if (seen.has(id)) {
      const prev = seen.get(id);
      if (!prev.sources.includes(row.source)) prev.sources.push(row.source);
      return;
    }
    seen.set(id, row);
    row.sources = [row.source];
    row.key = newKey();
    candidates.push(row);
  }
  for (const r of records) {
    let month;
    for (const original of r.body.split('\n')) {
      const line = original.replace(/[*_#]/g, '').trim(),
        match = line.match(/(?:^|[^\d])(1[0-2]|0?[1-9])\s*月(?!份?\s*[-—至])/);
      if (/^#/.test(original)) month = match?.[1];
      const n = match?.[1] ?? line.match(/^\|\s*(1[0-2]|0?[1-9])\s*\|/)?.[1] ?? month;
      const base = { source: r, original, suggested: /建议|暂定|可选|尝试/.test(line) };
      const books = [...line.matchAll(/《([^》]+)》/g)];
      if (n && books.length) {
        const period = year + '-' + n.padStart(2, '0');
        for (const b of books) add({ ...base, group: period, month: period, title: b[1], metric: 'book' });
      } else if (!match) {
        const metric = Object.keys(patterns).find((k) => patterns[k].test(line));
        if (metric) {
          const unit = metrics[metric][2],
            number = line.match(new RegExp('(\\d+)\\s*(?:\\|\\s*)?' + unit));
          if (number) add({ ...base, group: metric, metric, title: metrics[metric][0], target: +number[1] });
        } else if (/^#{1,3}\s/.test(original) && line)
          add({ ...base, group: 'heading:' + line, title: line, heading: true, suggested: true });
      }
    }
  }
  for (const row of candidates) {
    row.conflict = candidates.some((other) => other !== row && other.group === row.group);
    row.selected = !row.conflict && !row.suggested;
  }
  return candidates;
}
export function importChanges(plan, selected) {
  const ops = [],
    sources = new Map(),
    goals = [...plan.goals];
  for (const row of selected) {
    row.sourceKeys = row.sources.map((r) => {
      if (!sources.has(r.id)) {
        const prev = plan.sources.find((s) => s.type === 'record' && s.id === r.id);
        const value = {
          key: prev?.key ?? newKey(),
          type: 'record',
          id: r.id,
          title: r.title || '—',
          revision: r.revision,
        };
        sources.set(r.id, value.key);
        if (prev?.revision !== r.revision) ops.push({ op: 'putSource', value });
      }
      return sources.get(r.id);
    });
    if (row.heading) ops.push({ op: 'putDirection', value: { key: row.key, title: row.title } });
    if (row.target) {
      const old = goals.filter((g) => g.metric === row.metric);
      if (old.length > 1 || ops.some((x) => x.value?.metric === row.metric))
        throw Error('同一指标存在多个目标，请逐项核对');
      const value = {
        state: 'open',
        key: row.key,
        ...old[0],
        title: row.title,
        unit: metrics[row.metric][2],
        metric: row.metric,
        target: +row.target,
        sourceKeys: [...new Set([...(old[0]?.sourceKeys ?? []), ...row.sourceKeys])],
      };
      if (!old.length) goals.push(value);
      ops.push({ op: 'putGoal', value });
    }
  }
  for (const row of selected.filter((r) => r.month)) {
    const linked = goals.filter((g) => g.metric === 'book');
    if (linked.length !== 1) throw Error('请先指定一个年度阅读目标，未安排的数字不会自动分配');
    if (plan.months.some((m) => m.month === row.month && m.items.some((i) => i.book?.title === row.title)))
      continue;
    ops.push({
      op: 'putItem',
      month: row.month,
      value: {
        key: row.key,
        sourceKeys: row.sourceKeys,
        title: '阅读《' + row.title + '》',
        book: { title: row.title },
        goalKey: linked[0].key,
        target: 1,
        basis: row.suggested ? 'suggested' : 'planned',
        state: 'open',
      },
    });
  }
  return ops;
}
