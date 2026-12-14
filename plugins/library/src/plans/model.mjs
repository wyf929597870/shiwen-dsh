import sha256 from 'fast-sha256';
import { plan } from '../../../../integration/plans.mjs';

export const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
const encoder = new TextEncoder();
export const digest = (value) =>
  Array.from(sha256.hash(encoder.encode(canonical(value))), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
export function check(ok, message, code = 'invalid_operation', status = 400, currentRevision) {
  if (!ok) throw Object.assign(Error(message), { code, status, currentRevision });
}
export const find = (list, key) => list.find((x) => x.key === key);
export const monthFor = (p, key) => p.months.find((m) => find(m.items, key));
export const itemFor = (p, key) => find(monthFor(p, key)?.items ?? [], key);
export function period(p, month) {
  check(!month || month.startsWith(p.year + '-'), '月份不属于所选年份', 'invalid_period');
}
const units = { book: '本', essay: '篇', freewrite: '次', exercise: '次', reflection: '篇', inquiry: '个' };
export function validate(p) {
  const parsed = plan.safeParse(p);
  check(parsed.success, '计划字段无效 ' + (parsed.error?.issues[0].path.join('.') ?? ''), 'invalid_plan');
  check(encoder.encode(JSON.stringify(p)).length <= 262144, '年度计划超过 256 KiB', 'plan_too_large', 413);
  const valid = (ok, path) => check(ok, '计划无效 · ' + path, 'invalid_plan');
  try {
    new Intl.DateTimeFormat('en', { timeZone: p.timeZone });
    valid(!/^[+-]/.test(p.timeZone), 'timeZone');
  } catch {
    valid(false, 'timeZone');
  }
  const unique = (keys, path) => valid(keys.length === new Set(keys).size, path + ' 重复');
  const items = p.months.flatMap((m) => m.items);
  for (const [name, list] of Object.entries({
    items,
    directions: p.directions,
    goals: p.goals,
    milestones: p.milestones,
    sources: p.sources,
    outcomes: p.outcomes,
  }))
    unique(
      list.map((x) => x.key),
      name,
    );
  unique(
    p.months.map((m) => m.month),
    'month',
  );
  for (const x of [...p.outcomes, ...p.goals, ...p.milestones, ...items]) {
    if (x.directionKey) valid(find(p.directions, x.directionKey), x.key + '.directionKey');
    unique(x.sourceKeys ?? [], x.key + '.sourceKeys');
    for (const key of x.sourceKeys ?? []) valid(find(p.sources, key), x.key + '.sourceKeys.' + key);
    if (x.target) valid(x.state !== 'done', x.key + ' 数量由进度计算');
  }
  for (const s of p.sources)
    valid(
      s.type === 'annotation'
        ? s.parentId && s.versionId && s.contentHash
        : !s.parentId && !s.versionId && !s.contentHash,
      s.key + ' 批注锚点',
    );
  for (const g of p.goals)
    valid(
      g.metric === 'qualitative'
        ? !g.target && !g.unit
        : g.target && g.unit && (!units[g.metric] || units[g.metric] === g.unit),
      g.key + ' 指标与单位不匹配',
    );
  for (const m of p.milestones) valid(m.fromMonth <= m.toMonth, m.key + ' 阶段月份');
  for (const m of p.months) {
    period(p, m.month);
    const totals = [];
    for (const i of m.items) {
      const g = find(p.goals, i.goalKey);
      valid(!i.goalKey || g, i.key + '.goalKey');
      valid(
        g ? !!g.target === !!i.target && (!i.unit || i.unit === g.unit) : !!i.target === !!i.unit,
        i.key + ' 月目标或单位',
      );
      valid(g?.metric === 'book' ? i.book && i.target === 1 : !i.book, i.key + ' 书目');
      if (g?.target && !i.book) totals.push(g.key);
    }
    unique(totals, m.month + ' 汇总月项');
  }
}
const groups = {
  putGoal: 'goals',
  putOutcome: 'outcomes',
  putDirection: 'directions',
  putMilestone: 'milestones',
  putSource: 'sources',
};
export function edit(p, facts, operations) {
  function month(key) {
    let row = p.months.find((m) => m.month === key);
    if (!row) p.months.push((row = { month: key, items: [] }));
    return row;
  }
  for (const { op, key, month: date, value, ...fields } of operations) {
    period(p, date);
    if (op === 'setOverview' || op === 'setMonth') {
      check(Object.keys(fields).length, '缺少变更字段');
      Object.assign(date ? month(date) : p, fields);
      continue;
    }
    if (value) {
      const list = date ? month(date).items : p[groups[op]],
        old = find(list, value.key);
      if (op === 'putItem') {
        check(!monthFor(p, value.key) || old, '请使用 moveItem 移动月项');
        if (old)
          check(
            !!old.target === !!value.target &&
              old.goalKey === value.goalKey &&
              old.unit === value.unit &&
              canonical(old.book) === canonical(value.book),
            '请使用换书或另建月项',
          );
      }
      if (old && op === 'putGoal')
        check(old.metric === value.metric && old.unit === value.unit, '请保留旧指标并新建目标');
      if (old) list[list.indexOf(old)] = value;
      else list.push(value);
      continue;
    }
    const item = itemFor(p, key);
    if (op === 'setState') {
      const row = fields.entity === 'item' ? item : find(p[fields.entity + 's'], key);
      check(row, '状态对象不存在');
      row.state = fields.state;
    } else if (op === 'unlinkSource') {
      check(find(p.sources, key), '来源不存在');
      p.sources = p.sources.filter((s) => s.key !== key);
    } else if (op === 'moveItem') {
      check(item, '月项不存在');
      const from = monthFor(p, key);
      if (from.month !== date) {
        from.items.splice(from.items.indexOf(item), 1);
        month(date).items.push(item);
      }
    } else {
      check(
        item?.book && !facts.some((f) => f.itemKey === key && f.active && f.op === 'confirm'),
        '已读完请再加一本，误记请先撤销',
      );
      if (canonical(item.book) === canonical(fields.book)) continue;
      item.book = fields.book;
      item.title = '阅读《' + item.book.title + '》';
      item.state = 'open';
      for (const f of facts) if (f.itemKey === key && f.op === 'start') f.active = false;
    }
  }
  validate(p);
}
