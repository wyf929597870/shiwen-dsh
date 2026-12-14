import { planTools, progress as actionSchema } from '../../../../integration/plans.mjs';
import { dateKey } from '../../legacy/content.mjs';
import { markdownSource } from '../../legacy/markdown.mjs';
import { check, validate, find, edit, digest, period, canonical, monthFor } from './model.mjs';
import { project, progress, recordsFor } from './progress.mjs';

export const planTables = ['plan_years', 'plan_facts', 'plan_history'];
const ddl = `
CREATE TABLE IF NOT EXISTS plan_years(year INTEGER PRIMARY KEY,revision INTEGER NOT NULL,plan_json TEXT NOT NULL,seed_key TEXT UNIQUE,input_hash TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plan_facts(year INTEGER REFERENCES plan_years(year),id TEXT,month TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(year,id));
CREATE INDEX IF NOT EXISTS plan_month ON plan_facts(year,month);
CREATE TABLE IF NOT EXISTS plan_history(year INTEGER REFERENCES plan_years(year),revision INTEGER,actor TEXT NOT NULL,request_id TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,changes_json TEXT NOT NULL,PRIMARY KEY(year,revision));
CREATE TABLE IF NOT EXISTS plan_receipts(epoch TEXT,actor TEXT,request_id TEXT,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(epoch,actor,request_id));`;
export function validateBackup(t) {
  const years = new Map();
  for (const y of t.plan_years) {
    const p = JSON.parse(y.plan_json);
    validate(p);
    check(
      p.year === y.year &&
        (p.seedKey ?? null) === y.seed_key &&
        /^[a-f0-9]{64}$/.test(y.input_hash) &&
        Number.isInteger(y.revision) &&
        y.revision > 0,
      '计划备份无效',
    );
    years.set(y.year, { p, revision: y.revision, count: 0 });
  }
  for (const row of t.plan_facts) {
    const { id, identity, at, reason, active, ...action } = JSON.parse(row.data);
    const { p } = years.get(row.year);
    check(
      id === row.id &&
        /^[a-f0-9]{64}$/.test(id) &&
        typeof active === 'boolean' &&
        row.month === action.month &&
        typeof reason === 'string' &&
        typeof at === 'string',
      '计划事实无效',
    );
    period(p, row.month);
    if (action.op === 'exclude') delete action.month;
    actionSchema.parse(action);
    const goal = find(p.goals, action.goalKey),
      item = monthFor(p, action.itemKey)?.items.find((i) => i.key === action.itemKey);
    const allowed = {
      confirm: ['book', 'essay', 'inquiry', 'reflection'],
      adjust: ['exercise', 'freewrite', 'manual'],
      exclude: ['exercise', 'freewrite'],
    };
    check(
      action.op !== 'revoke' &&
        (!allowed[action.op] || allowed[action.op].includes(goal?.metric)) &&
        (!item || !goal || item.goalKey === goal.key) &&
        (!('delta' in action) || action.delta !== 0) &&
        (action.op !== 'adjustItem' || (item?.target && !item.goalKey)) &&
        (action.op !== 'confirm' ||
          (Array.isArray(identity) && identity.every((x) => typeof x === 'string'))),
      '无效进度事实',
    );
    check(
      (!action.itemKey || monthFor(p, action.itemKey)) && (!action.goalKey || find(p.goals, action.goalKey)),
      '计划引用无效',
    );
  }
  for (const h of t.plan_history) {
    const y = years.get(h.year),
      v = JSON.parse(h.changes_json);
    check(
      y &&
        Number.isInteger(h.revision) &&
        h.revision > 0 &&
        h.revision <= y.revision &&
        Array.isArray(v.changes) &&
        Array.isArray(v.affectedMonths),
      '计划历史无效',
    );
    y.count++;
  }
  for (const y of years.values()) check(y.count === y.revision, '计划历史缺失');
}
function changes(before, after) {
  function entries({ p, facts }) {
    const map = new Map([['overview', { theme: p.theme, readingPolicy: p.readingPolicy }]]);
    for (const group of ['goals', 'directions', 'outcomes', 'sources', 'milestones'])
      for (const x of p[group]) map.set(group + ':' + x.key, x);
    for (const { items, ...m } of p.months) {
      map.set('month:' + m.month, m);
      for (const i of items) map.set('item:' + i.key, { ...i, month: m.month });
    }
    for (const f of facts) map.set('fact:' + f.id, f);
    return map;
  }
  const a = entries(before),
    b = entries(after);
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => canonical(a.get(k)) !== canonical(b.get(k)))
    .map((key) => ({ key, before: a.get(key) ?? null, after: b.get(key) ?? null }));
}
export function createPlans({ db, api, syncMeta }) {
  db.exec(ddl);
  const one = (sql, ...args) => db.prepare(sql).get(...args),
    all = (sql, ...args) => db.prepare(sql).all(...args),
    run = (sql, ...args) => db.prepare(sql).run(...args);
  const library = () => syncMeta('sync_library_id'),
    epoch = () => syncMeta('sync_epoch');
  function sourceStatus(s) {
    if (
      !(s.type === 'annotation'
        ? s.parentId && s.versionId && s.contentHash
        : !s.parentId && !s.versionId && !s.contentHash)
    )
      return { ...s, status: 'invalid', currentRevision: null };
    const r =
      s.type === 'theme'
        ? one('SELECT revision FROM themes WHERE id=?', s.id)
        : s.type === 'exploration'
          ? one('SELECT revision FROM exploration_questions WHERE id=?', s.id)
          : api.get(s.id);
    const anchor = r?.annotationOf;
    const parent = anchor && api.get(anchor.recordId);
    const missing =
      !r ||
      r.deleted ||
      (s.type === 'record' && anchor) ||
      (s.type === 'annotation' && (!anchor || !parent || parent.deleted));
    const changed =
      r?.revision !== s.revision ||
      (s.type === 'annotation' &&
        (s.parentId !== anchor?.recordId ||
          s.versionId !== anchor?.versionId ||
          s.contentHash !== anchor?.contentHash));
    return {
      ...s,
      kind: r?.kind,
      status: missing ? 'missing' : changed ? 'changed' : 'current',
      currentRevision: missing ? null : r.revision,
    };
  }
  function material({ expectedLibraryId, id }) {
    check(expectedLibraryId === library(), '资料库已切换', 'library_changed', 409);
    const r = api.get(id);
    check(r && !r.deleted && !r.annotationOf, '资料已不可用');
    return { id, title: r.title, revision: r.revision, body: markdownSource(r.doc) };
  }
  const load = (year) => {
    const row = one('SELECT * FROM plan_years WHERE year=?', year);
    return (
      row && {
        p: JSON.parse(row.plan_json),
        revision: row.revision,
        facts: all('SELECT data FROM plan_facts WHERE year=? ORDER BY id', year).map((f) =>
          JSON.parse(f.data),
        ),
      }
    );
  };
  function records(p) {
    const needed = new Set(p.goals.map((g) => g.metric));
    if (!['exercise', 'freewrite', 'reflection', 'essay'].some((k) => needed.has(k))) return [];
    const rows = all(
      `SELECT r.id,r.title,r.kind,r.origin,r.created,r.doc,r.revision,i.record imported,d.record dated,CASE WHEN i.record IS NOT NULL THEN i.day ELSE d.day END contentDay
   FROM records r LEFT JOIN imports i ON i.record=r.id LEFT JOIN record_dates d ON d.record=r.id WHERE r.deleted=0 AND r.kind IN ('journal','freewrite','reading_note','article')
   AND (CASE WHEN i.record IS NOT NULL THEN i.day WHEN d.record IS NOT NULL THEN d.day ELSE substr(r.created,1,10) END)
   BETWEEN ? AND ? ORDER BY r.id`,
      p.year - 1 + '-12-31',
      p.year === 9999 ? '9999-12-31' : p.year + 1 + '-01-01',
    );
    return recordsFor(p, rows);
  }
  const snapshot = ({ p, facts, revision }, rows = records(p)) =>
    project(p, facts, rows, sourceStatus, revision);
  function preview({ plan: p, expectedLibraryId }) {
    const { year } = p,
      libraryId = library(),
      inputHash = digest({ plan: p, expectedLibraryId });
    const existing = one(
      'SELECT year,revision,seed_key,input_hash FROM plan_years WHERE year=? OR seed_key=? ORDER BY year=? DESC',
      year,
      p.seedKey ?? null,
      year,
    );
    const items = p.months.flatMap((m) => m.items);
    const counts = {
      goals: p.goals.length,
      months: p.months.length,
      items: items.length,
      planned: items.filter((i) => i.basis === 'planned').length,
      suggested: items.filter((i) => i.basis === 'suggested').length,
      sources: p.sources.length,
    };
    const blockers = [],
      warnings = [];
    try {
      validate(p);
    } catch (e) {
      if (e.status === 413) throw e;
      blockers.push({ code: e.code, message: e.message });
    }
    const sourceVersions = p.sources
      .map(sourceStatus)
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const s of sourceVersions)
      if (s.status !== 'current')
        blockers.push({
          path: 'sources.' + s.key,
          code: 'source_changed',
          status: s.status,
          currentRevision: s.currentRevision,
        });
    for (const g of p.goals)
      if (
        items
          .filter((i) => i.goalKey === g.key && i.state !== 'dropped')
          .reduce((n, i) => n + (i.target || 0), 0) > g.target
      )
        warnings.push({ path: 'goals.' + g.key, message: '月度合计超过年度目标' });
    const status = existing
      ? p.seedKey && existing.input_hash === inputHash
        ? 'already_initialized'
        : 'exists'
      : blockers.length
        ? 'blocked'
        : 'ready';
    return {
      status,
      libraryId,
      year,
      inputHash,
      counts,
      blockers,
      warnings,
      revision: existing?.revision,
      previewHash:
        status === 'ready'
          ? digest({ v: 1, libraryId, epoch: epoch(), inputHash, yearState: null, sourceVersions })
          : null,
    };
  }
  function read(name, a) {
    const { year, month, view, cursor, limit = 20 } = a,
      libraryId = library(),
      timeZone = api.exploration.timezone();
    const currentMonth = dateKey(Date.now(), timeZone).slice(0, 7);
    const page = (array, version) => {
      const { cursor: _, expectedLibraryId, revision, ...query } = a;
      const token = (n) => n + '.' + digest([libraryId, epoch(), name, query, n, version]);
      const offset = cursor ? Number(cursor.split('.')[0]) : 0;
      check(
        !cursor ||
          (expectedLibraryId && Number.isSafeInteger(offset) && offset > 0 && cursor === token(offset)),
        '分页已过期，请从头读取',
        'cursor_stale',
        409,
      );
      return {
        items: array.slice(offset, offset + limit),
        nextCursor: offset + limit < array.length ? token(offset + limit) : null,
      };
    };
    if (name === 'list') {
      const list = all(
        "SELECT year,revision,json_extract(plan_json,'$.theme') theme FROM plan_years ORDER BY year DESC",
      ).filter((r) => !year || r.year === year);
      return { libraryId, timeZone, currentMonth, ...page(list, list) };
    }
    period(a, month);
    check(
      !month || !view || ['month', 'evidence', 'home'].includes(view),
      '该视图不能指定月份',
      'invalid_period',
    );
    if (view === 'month') check(month, '请选择月份', 'invalid_period');
    if (view === 'home')
      check(
        (month ?? currentMonth) === currentMonth && +currentMonth.slice(0, 4) === year,
        '首页只展示当月',
        'period_mismatch',
      );
    if (view === 'evidence') check(!!a.goalKey !== !!a.itemKey, '请选择一项目标或独立月项');
    else check(!a.goalKey && !a.itemKey, '该视图不支持目标筛选');
    const data = load(year);
    if (!data) {
      check(!cursor, '分页已过期', 'cursor_stale', 409);
      return { libraryId, year, exists: false, revision: null };
    }
    const { revision, p } = data,
      base = { libraryId, year, revision, exists: true, view };
    check(
      !a.revision || a.revision === revision,
      '计划版本已变化，当前 v' + revision,
      cursor ? 'cursor_stale' : 'revision_conflict',
      409,
      revision,
    );
    if (name === 'history') {
      const entries = all('SELECT * FROM plan_history WHERE year=? ORDER BY revision DESC', year)
        .map((h) => {
          const { changes, ...summary } = JSON.parse(h.changes_json);
          return {
            revision: h.revision,
            at: h.at,
            reason: h.reason,
            actor: h.actor.split(':')[0],
            ...summary,
            ...(a.entryRevision ? { changes } : {}),
          };
        })
        .filter(
          (h) =>
            (!a.entryRevision || a.entryRevision === h.revision) &&
            (!month || h.affectedMonths.includes(month)),
        );
      return { ...base, ...page(entries, revision) };
    }
    check(!cursor || ['month', 'evidence'].includes(view), '此视图不能翻页');
    if (view === 'export') return { libraryId, year, revision, plan: p };
    const { months, evidence, ...annual } = snapshot(data);
    const head = { ...base, theme: p.theme, statsVersion: annual.statsVersion };
    if (view === 'year')
      return {
        ...head,
        ...annual,
        months: months.map(({ month, focus, items, actual }) => ({
          month,
          focus,
          count: items.length,
          actual,
        })),
      };
    if (view === 'evidence') {
      const entries = evidence.get(a.goalKey ? 'goal:' + a.goalKey : 'item:' + a.itemKey);
      check(entries, '目标不存在');
      return {
        ...head,
        ...page(
          entries.filter((e) => !month || e.month === month),
          annual.statsVersion,
        ),
      };
    }
    const m = months.find((m) => m.month === (month ?? currentMonth));
    if (view === 'month') return { ...head, ...m, ...page(m.items, annual.statsVersion) };
    const active = m.items
      .filter((i) => !['done', 'dropped'].includes(i.displayState))
      .sort((a, b) => Number(a.basis === 'suggested') - Number(b.basis === 'suggested'));
    return {
      ...base,
      statsVersion: annual.statsVersion,
      month: currentMonth,
      total: m.items.length,
      completed: m.items.filter((i) => i.displayState === 'done').length,
      items: active.slice(0, 3).map(({ key, title, actual, target, unit, basis, displayState }) => ({
        key,
        title,
        actual,
        target,
        unit,
        basis,
        displayState,
      })),
    };
  }
  function write(name, a, actor) {
    const libraryId = library(),
      year = a.year ?? a.plan.year,
      { requestId } = a,
      at = new Date().toISOString();
    const fingerprint = digest([name, a]),
      key = [epoch(), actor, requestId];
    const receipt = one('SELECT * FROM plan_receipts WHERE epoch=? AND actor=? AND request_id=?', ...key);
    if (receipt) {
      check(receipt.fingerprint === fingerprint, '请求号已使用', 'request_reused', 409);
      return JSON.parse(receipt.result);
    }
    if (actor.startsWith('external:'))
      check(
        !one('SELECT 1 FROM external_requests WHERE client_id=? AND request_id=?', actor.slice(9), requestId),
        '请求号已使用',
        'request_reused',
        409,
      );
    const save = (result) => {
      run('INSERT INTO plan_receipts VALUES(?,?,?,?,?)', ...key, fingerprint, JSON.stringify(result));
      return result;
    };
    let result = { libraryId, year, requestId },
      diff = [],
      affectedMonths = [],
      changedKeys = [];
    if (name === 'create') {
      const v = preview(a);
      if (v.status === 'already_initialized')
        return save({
          ...result,
          status: v.status,
          revision: v.revision,
          inputHash: v.inputHash,
          counts: v.counts,
        });
      check(v.status !== 'exists', '年度或种子已存在', 'year_exists', 409);
      check(v.previewHash === a.previewHash, '预检已过期，请重新核对来源', 'preview_stale', 409);
      run(
        'INSERT INTO plan_years VALUES(?,?,?,?,?,?,?)',
        year,
        1,
        JSON.stringify(a.plan),
        a.plan.seedKey ?? null,
        v.inputHash,
        at,
        at,
      );
      result = { ...result, status: 'created', revision: 1, inputHash: v.inputHash, counts: v.counts };
      affectedMonths = a.plan.months.map((m) => m.month);
      diff = [{ key: 'create', after: v.counts }];
    } else {
      const data = load(year);
      check(data, '年度计划不存在');
      check(
        data.revision === a.revision,
        '版本冲突，当前 v' + data.revision,
        'revision_conflict',
        409,
        data.revision,
      );
      const before = structuredClone(data),
        { p, facts } = data;
      let rows;
      if (name === 'update') {
        edit(p, facts, a.operations);
        for (const s of p.sources)
          if (canonical(find(before.p.sources, s.key)) !== canonical(s))
            check(sourceStatus(s).status === 'current', '来源已变化 ' + s.key, 'source_changed', 409);
      } else {
        rows = records(p);
        progress(p, facts, a, rows, sourceStatus);
      }
      diff = changes(before, data);
      changedKeys = diff.map((d) => d.key);
      affectedMonths = [
        ...new Set(
          diff
            .flatMap((d) => [d.before?.month, d.after?.month, monthFor(p, d.after?.itemKey)?.month])
            .filter(Boolean),
        ),
      ];
      if (diff.length) {
        facts.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        data.revision++;
        run(
          'UPDATE plan_years SET revision=?,plan_json=?,updated_at=? WHERE year=?',
          data.revision,
          JSON.stringify(p),
          at,
          year,
        );
        for (const f of facts)
          if (changedKeys.includes('fact:' + f.id))
            run('INSERT OR REPLACE INTO plan_facts VALUES(?,?,?,?)', year, f.id, f.month, JSON.stringify(f));
      }
      result = {
        ...result,
        revision: data.revision,
        status: diff.length ? 'updated' : 'unchanged',
        changedKeys,
        affectedMonths,
      };
      if (rows) {
        const s = snapshot(data, rows),
          item = s.months.flatMap((m) => m.items).find((i) => i.key === a.action.itemKey);
        result.statsVersion = s.statsVersion;
        result.actual = find(s.goals, a.action.goalKey)?.actual ?? item?.actual ?? null;
        result.itemActual = item?.actual ?? null;
      }
    }
    if (diff.length)
      run(
        'INSERT INTO plan_history VALUES(?,?,?,?,?,?,?)',
        year,
        result.revision,
        actor,
        requestId,
        at,
        a.reason ?? '创建年度计划',
        JSON.stringify({ changes: diff, affectedMonths, changedKeys }),
      );
    return save(result);
  }
  function call(tool, input, actor = 'owner') {
    check(Object.hasOwn(planTools, tool), '未知计划操作');
    if (input?.plan?.formatVersion !== undefined)
      check(input.plan.formatVersion === 1, '不支持的计划格式', 'unsupported_format');
    const parsed = planTools[tool].schema.safeParse(input);
    check(parsed.success, '参数错误 ' + (parsed.error?.issues[0].path.join('.') ?? ''), 'invalid_plan');
    const a = parsed.data,
      name = tool.slice('shiwen_plan_'.length);
    check(!a.expectedLibraryId || a.expectedLibraryId === library(), '资料库已切换', 'library_changed', 409);
    const result = a.requestId
      ? db.transaction(() => write(name, a, actor))()
      : name === 'preview'
        ? preview(a)
        : read(name, a);
    if (actor.startsWith('external:'))
      run('UPDATE external_clients SET last_used=? WHERE id=?', new Date().toISOString(), actor.slice(9));
    return result;
  }
  // A phone-first library may already have progress when it joins the desktop.
  // Import the entire year atomically. Never replace an existing year or seed.
  const createFromPhone = db.transaction((args, actor) => {
    const { expectedLibraryId, requestId, sourceLibraryId } = args;
    check(expectedLibraryId === library(), '资料库已切换', 'library_changed', 409);
    const key = [epoch(), actor + ':create', requestId];
    const fingerprint = digest(args);
    const prior = one('SELECT * FROM plan_receipts WHERE epoch=? AND actor=? AND request_id=?', ...key);
    if (prior) {
      check(prior.fingerprint === fingerprint, '请求号已使用', 'request_reused', 409);
      return JSON.parse(prior.result);
    }
    const { plan: p, actions = [] } = structuredClone(args);
    check(!p.seedKey, '手机不能执行私人初始化');
    check(!load(p.year), '电脑已有同年计划，手机计划已保留，请核对后处理', 'year_exists', 409);
    if (sourceLibraryId && sourceLibraryId !== expectedLibraryId) {
      const mapped = (id) =>
        one(
          'SELECT target_id FROM sync_merge_mapping WHERE source_library=? AND target_library=? AND source_id=?',
          sourceLibraryId,
          expectedLibraryId,
          id,
        )?.target_id ?? id;
      function remap(s) {
        if (!s) return;
        for (const field of ['id', 'parentId', 'versionId']) if (s[field]) s[field] = mapped(s[field]);
      }
      p.sources.forEach(remap);
      for (const a of actions) {
        if (a.source && a.evidenceKey === a.source.id) a.evidenceKey = mapped(a.evidenceKey);
        remap(a.source);
        if (a.sourceId) a.sourceId = mapped(a.sourceId);
      }
    }
    const input = { expectedLibraryId, plan: p };
    const v = preview(input);
    check(v.status === 'ready', v.blockers[0]?.message || '请核对手机计划及关联资料', 'invalid_plan', 409);
    const result = call('shiwen_plan_create', { ...input, previewHash: v.previewHash, requestId }, actor);
    for (const [index, action] of actions.entries()) {
      const row = call(
        'shiwen_plan_progress',
        {
          expectedLibraryId,
          year: p.year,
          action,
          revision: result.revision,
          reason: '手机计划首次同步',
          requestId: digest([requestId, index]),
        },
        actor,
      );
      result.revision = row.revision;
    }
    run('INSERT INTO plan_receipts VALUES(?,?,?,?,?)', ...key, fingerprint, JSON.stringify(result));
    return result;
  });
  return { call, material, load, snapshot, createFromPhone };
}
