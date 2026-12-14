import { dateKey, readDoc, count } from '../../legacy/content.mjs';
import { markdownSource } from '../../legacy/markdown.mjs';
import { parseJournalGoals } from '../../legacy/review-goals.mjs';
import { find, itemFor, monthFor, period, check, digest } from './model.mjs';

const norm = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s《》]/gu, '')
    .replace(/\/$/, '');
const sum = (rows, field) => rows.reduce((n, r) => n + (r[field] || 0), 0);
const automatic = ['exercise', 'freewrite'];
export function recordsFor(p, records) {
  const rows = [];
  for (const r of records) {
    const day = r.imported || r.dated ? r.contentDay : dateKey(r.created, p.timeZone);
    if (!day?.startsWith(p.year + '-')) continue;
    const doc = r.doc ? JSON.parse(r.doc) : null;
    const personal =
      r.origin === 'personal' &&
      (doc ? count(readDoc(doc, r.origin).groups.personal) > 0 : r.personal === true);
    let metric,
      candidate = false;
    if (r.kind === 'freewrite' && (personal || r.origin === 'unknown')) {
      metric = 'freewrite';
      candidate = !personal;
    } else if (
      r.kind === 'journal' &&
      personal &&
      parseJournalGoals(doc ? markdownSource(doc) : r.journal || '').exercise?.completed
    )
      metric = 'exercise';
    else if (r.kind === 'reading_note' && personal) {
      metric = 'reflection';
      candidate = true;
    } else if (r.kind === 'article' && personal) {
      metric = 'essay';
      candidate = true;
    } else continue;
    rows.push({
      metric,
      candidate,
      sourceId: r.id,
      revision: r.revision,
      label: r.title,
      day,
      month: day.slice(0, 7),
      evidenceKey: metric + ':' + (metric === 'exercise' ? day : r.id),
    });
  }
  return rows;
}
export function progress(p, facts, args, rows, sourceStatus) {
  const { action: a, requestId, reason } = args;
  const item = itemFor(p, a.itemKey),
    g = find(p.goals, a.goalKey ?? item?.goalKey);
  period(p, a.month);
  if (a.itemKey) check(item && (!a.goalKey || item.goalKey === a.goalKey), '月项与目标不匹配');
  if (a.goalKey) check(g, '目标不存在');
  const same = (f) => f.goalKey === a.goalKey && f.op === a.op;
  let id,
    identity,
    month = a.month;
  if (a.op === 'revoke') {
    const f = facts.find(
      (f) => f.op === 'confirm' && f.goalKey === a.goalKey && f.evidenceKey === a.evidenceKey,
    );
    check(f, '没有这项确认');
    f.active = false;
    return;
  }
  if (a.op === 'exclude') {
    check(automatic.includes(g.metric), '只能排除自动依据');
    id = digest([a.goalKey, a.op, a.sourceId]);
    const row = rows.find((r) => r.sourceId === a.sourceId && r.metric === g.metric && !r.candidate);
    const old = facts.find((f) => f.id === id);
    check(row || old, '找不到计数依据');
    if (!!old?.active === a.excluded) return;
    month = row?.month ?? old.month;
  } else {
    check(item?.state !== 'dropped' && g?.state !== 'dropped', '已放弃，请先重新打开');
    if (a.op === 'confirm') {
      check(['book', 'essay', 'reflection', 'inquiry'].includes(g.metric), '此指标不能手工确认');
      if (a.source) {
        const s = sourceStatus(a.source);
        check(s.status === 'current', '确认依据已变更', 'source_changed', 409);
        if (g.metric === 'essay') check(s.kind === 'article', '请关联具体文章或使用外部作品标识');
        if (g.metric === 'reflection')
          check(
            s.kind === 'article' ||
              (s.kind === 'reading_note' &&
                rows.some((r) => r.sourceId === s.id && r.metric === 'reflection')),
            '请选择有个人感想的笔记或札记文章',
          );
      }
      const title = norm(item?.book?.title ?? a.label);
      identity =
        g.metric === 'book'
          ? ['book', title, norm(item?.book?.author ?? '')]
          : a.source
            ? [a.source.type, a.source.id]
            : ['external', norm(a.evidenceKey)];
      check(title && identity[1], '缺少作品标识');
      id = digest([a.goalKey, a.op, a.evidenceKey]);
      const old = facts.find(
        (f) =>
          same(f) &&
          f.active &&
          (id === f.id ||
            digest(identity) === digest(f.identity) ||
            (g.metric === 'book' && title === f.identity[1] && (!identity[2] || !f.identity[2])) ||
            (item?.book && f.itemKey === item.key)),
      );
      if (old) {
        check(
          digest(identity) === digest(old.identity) && old.month === month && old.itemKey === a.itemKey,
          '与已有确认冲突',
          'evidence_conflict',
          409,
        );
        return;
      }
    } else if (a.op === 'start') {
      check(
        !facts.some((f) => f.itemKey === item.key && f.active && f.op === 'confirm') &&
          monthFor(p, item.key).month === month &&
          item.state === 'open',
        '只能开始该月开放项',
      );
      id = digest([a.op, item.key]);
      if (facts.some((f) => f.id === id && f.active)) return;
    } else {
      check(
        a.delta &&
          (a.op === 'adjustItem'
            ? !item.goalKey && item.target
            : ['manual', ...automatic].includes(g.metric)),
        '此项不可调整或差额为零',
      );
      id = digest(['adjust', requestId, args.revision]);
    }
  }
  const fact = {
    ...a,
    month,
    id,
    identity,
    reason,
    active: a.excluded ?? true,
    at: new Date().toISOString(),
  };
  const at = facts.findIndex((f) => f.id === id);
  if (at < 0) facts.push(fact);
  else facts[at] = fact;
}
function evidenceFor(g, rows, facts, sourceStatus) {
  const relevant = facts.filter((f) => f.goalKey === g.key && f.active);
  const excluded = new Set(relevant.filter((f) => f.op === 'exclude').map((f) => f.sourceId));
  const confirmed = new Set(
    relevant.filter((f) => f.op === 'confirm' && f.source?.type === 'record').map((f) => f.source.id),
  );
  const seen = new Set(),
    out = [];
  for (const row of rows) {
    if (row.metric !== g.metric && !(row.metric === 'essay' && g.metric === 'reflection')) continue;
    if (row.candidate && confirmed.has(row.sourceId)) continue;
    const skip = excluded.has(row.sourceId);
    const amount = skip || row.candidate || seen.has(row.evidenceKey) ? 0 : 1;
    if (amount) seen.add(row.evidenceKey);
    out.push({
      ...row,
      excluded: skip,
      amount,
      reason: skip ? relevant.find((f) => f.sourceId === row.sourceId)?.reason : undefined,
    });
  }
  for (const f of relevant) {
    if (f.op === 'exclude' && out.some((r) => r.sourceId === f.sourceId)) continue;
    out.push({
      ...f,
      sourceStatus: f.source ? sourceStatus(f.source).status : undefined,
      amount: f.delta ?? Number(f.op === 'confirm'),
    });
  }
  return out;
}
const display = (i, actual, started) =>
  i.state !== 'open'
    ? i.state
    : i.target && actual >= i.target
      ? 'done'
      : actual || started
        ? 'in_progress'
        : 'not_started';
export function project(p, facts, rows, sourceStatus, revision) {
  const sources = p.sources.map(sourceStatus),
    evidence = new Map();
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = p.year + '-' + String(i + 1).padStart(2, '0');
    const data = p.months.find((m) => m.month === month);
    return {
      month,
      ...data,
      items: data?.items ?? [],
      actual: {},
      milestones: p.milestones.filter((m) => m.fromMonth <= i + 1 && m.toMonth >= i + 1),
    };
  });
  const goals = p.goals.map((g) => {
    const entries = evidenceFor(g, rows, facts, sourceStatus);
    evidence.set('goal:' + g.key, entries);
    const basisBreakdown = months.map((m) => {
      const lines = m.items.filter((i) => i.goalKey === g.key && i.state !== 'dropped' && i.target);
      const quota = (b) =>
        lines.some((i) => i.basis === b)
          ? sum(
              lines.filter((i) => i.basis === b),
              'target',
            )
          : null;
      const data = entries.filter((e) => e.month === m.month);
      const repeated = data.some(
        (e) =>
          e.op === 'confirm' &&
          entries.some(
            (other) => other !== e && other.op === 'confirm' && norm(e.label) === norm(other.label),
          ),
      );
      const raw = sum(
          data.filter((e) => !e.delta),
          'amount',
        ),
        delta = sum(data, 'delta');
      const actual = (m.actual[g.key] = g.target ? Math.max(0, raw + delta) : null);
      return {
        month: m.month,
        candidates: data.filter((e) => e.candidate && ['essay', 'reflection'].includes(g.metric)).length,
        planned: quota('planned'),
        suggested: quota('suggested'),
        actual,
        raw,
        delta,
        needsReview:
          repeated ||
          raw + delta < 0 ||
          !!(delta && raw) ||
          data.some(
            (e) =>
              (e.sourceStatus && e.sourceStatus !== 'current') || (e.candidate && g.metric === 'freewrite'),
          ),
      };
    });
    const actual = g.target ? sum(basisBreakdown, 'actual') : null;
    return {
      ...g,
      actual,
      basisBreakdown,
      unallocated: g.target ? g.target - sum(basisBreakdown, 'planned') : null,
      progressOrigin: automatic.includes(g.metric) ? 'automatic' : 'manual',
      needsReview: basisBreakdown.some((b) => b.needsReview),
      displayState: display(g, actual, false),
    };
  });
  for (const m of months)
    m.items = m.items.map((i) => {
      const g = find(goals, i.goalKey),
        own = facts.filter((f) => f.active && f.itemKey === i.key);
      if (!g) evidence.set('item:' + i.key, own);
      const finished = own.find((f) => f.op === 'confirm');
      const actual = i.book
        ? Number(!!finished)
        : g
          ? m.actual[g.key]
          : i.target
            ? Math.max(0, sum(own, 'delta'))
            : null;
      return {
        ...i,
        unit: g?.unit ?? i.unit,
        metric: g?.metric,
        actual,
        completedMonth: i.book ? finished?.month : undefined,
        displayState: display(
          i,
          actual,
          own.some((f) => f.op === 'start'),
        ),
      };
    });
  const statsVersion = digest([revision, sources, [...evidence]]);
  return {
    year: p.year,
    theme: p.theme,
    timeZone: p.timeZone,
    directions: p.directions,
    outcomes: p.outcomes,
    readingPolicy: p.readingPolicy,
    milestones: p.milestones,
    goals,
    sources,
    months,
    evidence,
    revision,
    statsVersion,
  };
}
