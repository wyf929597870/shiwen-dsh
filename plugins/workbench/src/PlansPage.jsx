import React, { useEffect, useState, useRef } from 'react';
import { PlanWorks } from './PlanWorks.jsx';
import { PlanEditor } from './PlanEditor.jsx';
import { PlanImport } from './PlanImport.jsx';
import { metrics, newKey } from './plan-import.mjs';

const locations = new Map();
const tool = (rpc, name, args) => rpc('shiwen_plan_' + name, args);
const empty = (year, timeZone) => ({
  formatVersion: 1,
  year,
  timeZone,
  theme: '',
  goals: [],
  directions: [],
  milestones: [],
  outcomes: [],
  sources: [],
  months: [],
});
const ended = (i) => ['done', 'dropped'].includes(i.displayState);
const stateLabel = (s, t) =>
  ({
    done: t('已完成', 'Done'),
    dropped: t('已放弃', 'Dropped'),
    paused: t('已暂停', 'Paused'),
    not_started: t('未开始', 'Not started'),
    in_progress: t('进行中', 'In progress'),
    open: t('开放', 'Open'),
  })[s];
function MoreActions({ label, children }) {
  const [visible, setVisible] = useState(false);
  const el = useRef(null);
  const trigger = useRef(null);
  const [above, setAbove] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const close = (event) => {
      if (!el.current?.contains(event.target)) setVisible(false);
    };
    const escape = (event) => {
      if (event.key === 'Escape') {
        setVisible(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape);
    };
  }, [visible]);
  return (
    <div className="pl-more" ref={el}>
      <button
        ref={trigger}
        aria-label={label}
        title={label}
        aria-expanded={visible}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const panel = event.currentTarget.closest('.pl-scroll').getBoundingClientRect();
          const space = Math.min(window.innerHeight, panel.bottom) - rect.bottom;
          setAbove(rect.top - Math.max(panel.top, 0) > space);
          setVisible(!visible);
        }}
      >
        •••
      </button>
      {visible && (
        <div
          className="pl-actions"
          data-above={above}
          role="group"
          aria-label={label}
          onClick={(e) => {
            if (e.target.closest('button')) setVisible(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
function Amount({ i, t }) {
  return (
    <span className="pl-amount">
      {i.basis === 'suggested' && <small>{t('建议', 'Suggested')} · </small>}
      {i.target && !i.book ? (
        <>
          {i.actual} / {i.approximate ? '≈' : ''}
          {i.target} {i.unit}{' '}
          {['paused', 'dropped', 'done'].includes(i.displayState) && stateLabel(i.displayState, t)}
        </>
      ) : i.completedMonth ? (
        i.completedMonth + t(' 读完', ' finished')
      ) : (
        stateLabel(i.displayState, t)
      )}
    </span>
  );
}
async function pages(rpc, name, args) {
  const first = await tool(rpc, name, args);
  let cursor = first.nextCursor;
  while (cursor) {
    const next = await tool(rpc, name, {
      ...args,
      expectedLibraryId: first.libraryId,
      revision: first.revision,
      cursor,
    });
    first.items.push(...next.items);
    cursor = next.nextCursor;
  }
  return first;
}
function useLibrary(rpc, home) {
  const [info, set] = useState(null),
    [error, fail] = useState(''),
    [seq, refresh] = useState(0);
  useEffect(() => {
    let live = true,
      n = 0;
    async function reload() {
      const token = ++n;
      try {
        const v = await pages(rpc, 'list', { limit: 50 });
        if (home && v.currentMonth)
          v.home = await tool(rpc, 'read', {
            year: +v.currentMonth.slice(0, 4),
            view: 'home',
            expectedLibraryId: v.libraryId,
          });
        if (live && token === n) {
          set(v);
          fail('');
        }
      } catch (e) {
        if (live && token === n) {
          set(null);
          fail(e.message);
        }
      }
    }
    reload();
    const timer = setInterval(reload, 60000);
    window.addEventListener('shiwen-library-updated', reload);
    window.addEventListener('focus', reload);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('shiwen-library-updated', reload);
      window.removeEventListener('focus', reload);
    };
  }, [rpc, home, seq]);
  return [info, error, () => refresh((x) => x + 1)];
}
export function HomeMonthPlan({ rpc, t, onOpen }) {
  const [info, error, retry] = useLibrary(rpc, true);
  if (error)
    return (
      <div role="alert">
        {error} <button onClick={retry}>{t('重试', 'Retry')}</button>
      </div>
    );
  if (!info) return null;
  const { home: h, currentMonth, libraryId } = info;
  function open(month, key) {
    locations.set(libraryId, { month, key, annual: false });
    onOpen();
  }
  return (
    <section className="pl-home">
      <header>
        <strong>
          {t('本月计划', 'This month')}　{currentMonth}
        </strong>
        <button onClick={() => open(currentMonth)}>{t('查看全部', 'View all')} ›</button>
      </header>
      {info.notice && <small>{info.notice}</small>}
      {h?.items?.map((i) => (
        <button key={i.key} onClick={() => open(currentMonth, i.key)}>
          <span>{i.title}</span>
          <Amount i={i} t={t} />
        </button>
      ))}
      {h && !h.items?.length && (
        <button onClick={() => open(currentMonth)}>
          {h.total
            ? t('已结束，完成 ', 'Finished · ') + h.completed + '/' + h.total
            : t('本月还没安排 · 去安排', 'No plans yet · Add one')}
        </button>
      )}
      {!h?.exists &&
        info.items?.slice(0, 3).map((i) => (
          <button key={i.year} onClick={() => open(i.year + '-01')}>
            {t('已有 ', 'View ')}
            {i.year}
            {t(' 年计划 · 查看', ' plan')} ›
          </button>
        ))}
    </section>
  );
}
export function PlansPage({ rpc, t, onSource, phone = false }) {
  const [info, error, refresh] = useLibrary(rpc, false);
  if (!info)
    return (
      <div role="status">
        {error || '…'} {error && <button onClick={refresh}>{t('重试', 'Retry')}</button>}
      </div>
    );
  if (!info.currentMonth) return <p>{info.notice}</p>;
  return <Workspace key={info.libraryId} {...{ rpc, t, onSource, phone, info, refresh }} />;
}
function Workspace({ rpc, t, onSource, phone, info, refresh }) {
  const { libraryId, currentMonth } = info,
    loc = locations.get(libraryId) || {};
  const [month, go] = useState(loc.month || currentMonth),
    [annual, tab] = useState(!!loc.annual),
    [data, set] = useState(null);
  const [edit, form] = useState(null),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [history, log] = useState(null),
    [details, show] = useState(null);
  const last = useRef(null),
    root = useRef(null),
    focus = useRef(loc.key),
    scroll = useRef(loc.scroll),
    generation = useRef(0);
  const editable = !phone || !info.conflict;
  const createAllowed = editable && (!phone || info.canCreate);
  const year = +month.slice(0, 4),
    header = { year, expectedLibraryId: libraryId };
  const yearTitle = t('年度计划', 'Annual plan'),
    monthTitle = t('月度计划', 'Monthly plan');
  const open = (type, label, row, defaults, operation) => {
    last.current = null;
    form({ type, label, row, defaults, operation, revision: data?.revision, base: data?.plan });
    fail('');
  };
  function navigate(m, a = annual) {
    if (+m.slice(0, 4) < 1900 || +m.slice(0, 4) > 9999) return;
    set(null);
    go(m);
    tab(a);
    form(null);
    log(null);
    show(null);
    fail('');
    if (root.current) root.current.scrollTop = 0;
    refresh();
  }
  function shift(n) {
    const d = new Date(year, +month.slice(-2) - 1 + (annual ? 12 * n : n), 1);
    navigate(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
  }
  useEffect(() => {
    const id = ++generation.current;
    let live = true;
    async function load() {
      try {
        const y = await tool(rpc, 'read', { ...header, view: 'year' });
        const [m, config] = y.exists
          ? await Promise.all([
              pages(rpc, 'read', { ...header, view: 'month', month, revision: y.revision, limit: 50 }),
              tool(rpc, 'read', { ...header, view: 'export', revision: y.revision }),
            ])
          : [{ items: [], milestones: [] }, { plan: empty(year, info.timeZone) }];
        if (!live || generation.current !== id) return;
        if (y.statsVersion !== m.statsVersion)
          throw Error(t('统计已变化，请重试', 'Progress changed. Retry.'));
        set({ y, m, plan: config.plan, revision: y.revision, month });
        if (!edit) fail('');
      } catch (e) {
        if (live) {
          fail(e.message);
          set(null);
        }
      }
    }
    load();
    return () => {
      live = false;
    };
  }, [month, info]);
  useEffect(() => {
    if (!data) return;
    if (scroll.current) root.current.scrollTop = scroll.current;
    if (focus.current)
      root.current.querySelector('[data-item="' + focus.current + '"]')?.scrollIntoView({ block: 'center' });
    scroll.current = null;
    focus.current = null;
    locations.set(libraryId, { month, annual });
  }, [data, annual]);
  const { y, m, plan, revision } = data ?? {};

  async function run(fn) {
    if (busy) return;
    lock(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(e.message);
      if (e.code === 'revision_conflict') refresh();
    } finally {
      lock(false);
    }
  }
  function save(change, reason) {
    return run(async () => {
      const base = edit ? edit.revision : revision;
      const payload = Array.isArray(change) ? { operations: change } : { action: change };
      const signature = JSON.stringify([payload, reason, base, year]);
      if (last.current?.signature !== signature) last.current = { signature, requestId: newKey() };
      const { requestId } = last.current;
      if (!base) {
        const p = empty(year, info.timeZone);
        for (const { op, month, value, ...fields } of change) {
          if (op === 'setOverview') Object.assign(p, fields);
          else if (op === 'putItem') {
            let container = p.months.find((m) => m.month === month);
            if (!container) p.months.push((container = { month, items: [] }));
            container.items.push(value);
          } else p[op.slice(3).toLowerCase() + 's'].push(value);
        }
        const input = { expectedLibraryId: libraryId, plan: p };
        const v = await tool(rpc, 'preview', input);
        if (v.status !== 'ready')
          throw Error(v.blockers.map((b) => b.message || b.path).join(' · ') || v.status);
        await tool(rpc, 'create', { ...input, previewHash: v.previewHash, requestId });
      } else
        await tool(rpc, payload.action ? 'progress' : 'update', {
          ...header,
          requestId,
          revision: base,
          reason,
          ...payload,
        });
      last.current = null;
      form(null);
      log(null);
      show(null);
      refresh();
    });
  }
  const adjust = (g, i) =>
    open('Adjust', t('手工调整', 'Adjust'), undefined, { goalKey: g?.key, itemKey: i?.key });
  const confirmWork = (g, i) =>
    open(
      'Confirm',
      i?.book ? t('读完', 'Finish book') : t('确认计入', 'Count toward') + ' · ' + g.title,
      undefined,
      {
        goalKey: g.key,
        itemKey: i?.key,
        label: i?.book?.title,
        evidenceKey: i?.book ? 'book:' + i.key : undefined,
      },
    );
  function evidence(g, i) {
    run(async () =>
      show({
        g,
        i,
        period: annual ? null : month,
        ...(await pages(rpc, 'read', {
          ...header,
          view: 'evidence',
          ...(!annual && { month }),
          revision,
          ...(g ? { goalKey: g.key } : { itemKey: i.key }),
        })),
      }),
    );
  }
  function source(s) {
    locations.set(libraryId, { month, annual, scroll: root.current.scrollTop });
    run(async () => {
      await onSource(s, libraryId);
    });
  }
  function statuses(kind, i) {
    return ['open', 'paused', 'dropped', ...(i.target ? [] : ['done'])]
      .filter((s) => s !== i.state)
      .map((state) => {
        const label =
          state === 'open'
            ? t('重新打开', 'Reopen')
            : state === 'paused'
              ? t('暂停', 'Pause')
              : state === 'dropped'
                ? t('放弃', 'Drop')
                : t('完成', 'Complete');
        return (
          <button
            key={state}
            data-state={state}
            onClick={() =>
              open('State', label + ' · ' + i.title, undefined, undefined, {
                op: 'setState',
                entity: kind,
                key: i.key,
                state,
              })
            }
          >
            {label}
          </button>
        );
      });
  }
  function controls(g, i) {
    if (!g) return i.target ? <button onClick={() => adjust(null, i)}>{t('调整', 'Adjust')}</button> : null;
    if (['essay', 'reflection'].includes(g.metric))
      return (
        <button onClick={() => evidence(g, i)}>
          {g.metric === 'essay' ? t('选文章', 'Articles') : t('选札记', 'Reflections')}
        </button>
      );
    return ['book', 'inquiry'].includes(g.metric) ? (
      <button onClick={() => confirmWork(g, i)}>
        {i?.book ? t('读完', 'Finish') : t('确认成果', 'Confirm work')}
      </button>
    ) : g.target ? (
      <button onClick={() => adjust(g, i)}>{t('调整', 'Adjust')}</button>
    ) : null;
  }
  function line(i) {
    const g = y.goals.find((g) => g.key === i.goalKey),
      row = plan.months.flatMap((m) => m.items).find((r) => r.key === i.key);
    return (
      <div className="pl-entry" key={i.key} data-item={i.key}>
        <div className="pl-copy">
          <strong>{i.title}</strong>
          {(i.book || i.note) && (
            <small>
              {[i.book?.author, i.book?.genre, i.book?.difficulty && '★'.repeat(i.book.difficulty), i.note]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
        </div>
        <Amount i={i} t={t} />
        {i.state === 'open' && !ended(i) && g?.progressOrigin !== 'automatic' && controls(g, i)}
        <MoreActions label={t('更多操作', 'More actions') + ' · ' + i.title}>
          {!ended(i) && (
            <>
              {i.displayState === 'not_started' && (
                <button onClick={() => save({ op: 'start', itemKey: i.key, month }, t('开始', 'Start'))}>
                  {t('开始', 'Start')}
                </button>
              )}
              {(g?.progressOrigin === 'automatic' || i.state !== 'open') && controls(g, i)}
              {i.book && (
                <button onClick={() => open('Swap', t('换书', 'Replace book'), row)}>
                  {t('换书', 'Replace book')}
                </button>
              )}
            </>
          )}
          {editable && i.book && i.completedMonth && (
            <button
              onClick={() => open('Item', t('再加一本', 'Another book'), undefined, { goalKey: i.goalKey })}
            >
              {t('再加一本', 'Another book')}
            </button>
          )}
          {editable && i.basis === 'suggested' && (
            <button
              onClick={() =>
                save(
                  [{ op: 'putItem', month, value: { ...row, basis: 'planned' } }],
                  t('采纳建议', 'Accept suggestion'),
                )
              }
            >
              {t('采纳为正式项', 'Accept suggestion')}
            </button>
          )}
          {editable && (
            <>
              <button onClick={() => open('Item', t('编辑月项', 'Edit item'), row)}>
                {t('编辑', 'Edit')}
              </button>
              <button onClick={() => open('Move', t('移至其他月份', 'Move'), row)}>
                {t('移动', 'Move')}
              </button>
            </>
          )}
          {i.target && <button onClick={() => evidence(g, i)}>{t('查看依据', 'Evidence')}</button>}
          {statuses('item', i)}
        </MoreActions>
      </div>
    );
  }
  const names = {
    Direction: t('方向', 'Direction'),
    Goal: t('目标', 'Goal'),
    Outcome: t('优先成果', 'Outcome'),
    Milestone: t('阶段', 'Stage'),
  };
  const addItem = (
    <button onClick={() => open('Item', t('添加月项', 'Add item'))}>＋ {t('添加月项', 'Add item')}</button>
  );
  const importButton = (
    <button onClick={() => open('Import', t('从资料生成', 'Import records'))}>
      {t('从资料生成', 'Import records')}
    </button>
  );
  const first = info.pending?.[0];
  return (
    <div className="pl-scroll" ref={root}>
      <div className="pl-page">
        <header className="pl-toolbar">
          <div className="pl-tabs">
            <button aria-pressed={!annual} onClick={() => navigate(month, false)}>
              {monthTitle}
            </button>
            <button aria-pressed={annual} onClick={() => navigate(month, true)}>
              {yearTitle}
            </button>
          </div>
          <div className="pl-date">
            <button aria-label={t('上一个', 'Previous')} onClick={() => shift(-1)}>
              ‹
            </button>
            <h1>
              <span>
                {annual ? t(year + ' 年', year) : t(year + ' 年 ' + Number(month.slice(-2)) + ' 月', month)}
              </span>
              <select
                aria-label={t('查看已有年份', 'Years')}
                value={year}
                onChange={(e) => navigate(e.target.value + month.slice(4))}
              >
                {[...new Set([year, ...info.items.map((i) => i.year)])].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </h1>
            <button aria-label={t('下一个', 'Next')} onClick={() => shift(1)}>
              ›
            </button>
            <button onClick={() => navigate(currentMonth, false)}>{t('回到本月', 'Today')}</button>
          </div>
        </header>
        {info.notice && <p>{info.notice}</p>}
        {first && (
          <details open={!!info.conflict}>
            <summary>
              {t('待同步', 'Pending')} · {info.pending.length}
            </summary>
            {info.pending.map((p) => (
              <p key={p.operationId}>
                {p.year} · v{p.baseRevision} · {p.operation.args.reason}
              </p>
            ))}
            {info.conflict && (
              <>
                <p role="alert">{info.conflict.message}</p>
                <pre>{JSON.stringify(first.operation.args, null, 2)}</pre>
                <pre>{JSON.stringify(info.remoteConflict, null, 2)}</pre>
                {first.operation.method !== 'create' && (
                  <button
                    onClick={() =>
                      run(async () => {
                        await rpc('planResolve', {
                          method: 'retry',
                          operationId: first.operationId,
                          revision:
                            info.remoteRevision ?? info.items.find((i) => i.year === +first.year)?.revision,
                        });
                        refresh();
                      })
                    }
                  >
                    {t('核对后按最新版本重试', 'Retry on latest version')}
                  </button>
                )}
                <button
                  onClick={() =>
                    run(async () => {
                      if (
                        !window.confirm(
                          t('确认放弃该年所有待同步修改？', 'Discard all pending changes for this year?'),
                        )
                      )
                        return;
                      await rpc('planResolve', { method: 'discard', operationId: first.operationId });
                      refresh();
                    })
                  }
                >
                  {t('放弃该年待同步修改', 'Discard queued year')}
                </button>
              </>
            )}
          </details>
        )}
        {error && !edit && (
          <p role="alert">
            {error}
            <button onClick={refresh}>{t('重试', 'Retry')}</button>
          </p>
        )}
        {data && month === data.month && (
          <>
            {!y.exists ? (
              <div className="pl-empty">
                <p>{t('这一年还没有计划', 'No plan for this year')}</p>
                {phone && !info.canCreate && <p>请更新电脑端并同步后，在此库创建计划。</p>}
                {createAllowed && (
                  <>
                    <button
                      className="pl-primary"
                      onClick={() => open('Overview', t('创建年度计划', 'Create annual plan'))}
                    >
                      {t('创建年度计划', 'Create annual plan')}
                    </button>
                    {!phone && importButton}
                    {addItem}
                  </>
                )}
                {info.items.map((i) => (
                  <button key={i.year} onClick={() => navigate(i.year + '-01')}>
                    {t('已有 ', 'View ')}
                    {i.year} {i.theme} ›
                  </button>
                ))}
              </div>
            ) : (
              <>
                {annual ? (
                  <>
                    <div className="pl-heading pl-line">
                      <h2>{y.theme || yearTitle}</h2>
                      {editable && (
                        <>
                          <button
                            onClick={() =>
                              open('Overview', t('编辑年度', 'Edit overview'), {
                                theme: plan.theme,
                                readingPolicy: plan.readingPolicy,
                              })
                            }
                          >
                            {t('编辑年度', 'Edit overview')}
                          </button>
                          {!phone && importButton}
                        </>
                      )}
                    </div>
                    {['Outcome', 'Goal', 'Direction', 'Milestone'].map((type) => {
                      const group = type.toLowerCase() + 's';
                      return (
                        <section className="pl-group" key={type}>
                          <div className="pl-line">
                            <h3>{names[type]}</h3>
                            {editable && (
                              <button
                                disabled={type === 'Outcome' && !plan.directions.length}
                                onClick={() => open(type, names[type])}
                              >
                                ＋ {names[type]}
                              </button>
                            )}
                          </div>
                          {y[group].map((r, n) => (
                            <details className="pl-row" key={r.key}>
                              <summary>
                                <span>
                                  {type === 'Outcome' && n + 1 + '. '}
                                  {r.fromMonth && r.fromMonth + '–' + r.toMonth + ' · '}
                                  {r.title || r.text}
                                </span>
                                {type === 'Goal' ? <Amount i={r} t={t} /> : r.state && stateLabel(r.state, t)}
                              </summary>
                              <div className="pl-annual-detail">
                                <p>
                                  {plan.directions.find((d) => d.key === r.directionKey)?.title} {r.note}
                                </p>
                                {type === 'Goal' && (
                                  <>
                                    <small>
                                      {t(...metrics[r.metric])} ·{' '}
                                      {r.progressOrigin === 'automatic'
                                        ? t('自动统计', 'Automatic')
                                        : t('手动确认', 'Manual')}
                                    </small>
                                    {controls(r)}
                                    <button onClick={() => evidence(r)}>
                                      {t('查看依据', 'Evidence')} {r.needsReview ? t('需核对', 'Check') : ''}
                                    </button>
                                  </>
                                )}
                                {r.state && statuses(type.toLowerCase(), r)}
                                {editable && (
                                  <button
                                    onClick={() =>
                                      open(
                                        type,
                                        names[type],
                                        plan[group].find((x) => x.key === r.key),
                                      )
                                    }
                                  >
                                    {t('编辑', 'Edit')}
                                  </button>
                                )}
                              </div>
                            </details>
                          ))}
                        </section>
                      );
                    })}
                    <p>{y.readingPolicy}</p>
                    <h3>{t('月份概览 · 安排数', 'Months · scheduled items')}</h3>
                    <div className="pl-grid pl-months">
                      {y.months.map((x) => (
                        <button key={x.month} onClick={() => navigate(x.month, false)}>
                          <strong>{t(Number(x.month.slice(-2)) + ' 月', x.month.slice(-2))}</strong>
                          <small>{t(x.count + ' 项', x.count + ' items')}</small>
                        </button>
                      ))}
                    </div>
                    <div className="pl-section-head">
                      <h3>{t('来源', 'Sources')}</h3>
                      {!phone && (
                        <button onClick={() => open('Source', t('添加出处', 'Link source'))}>
                          ＋ {t('添加出处', 'Link source')}
                        </button>
                      )}
                    </div>
                    {y.sources.map((s) => (
                      <div key={s.key} className="pl-entry pl-source">
                        <div className="pl-copy">
                          <button disabled={s.status === 'missing'} onClick={() => source(s)}>
                            {s.title} · v{s.revision}
                          </button>
                          {s.status === 'missing' && <small>{t('来源不可用', 'Unavailable')}</small>}
                          {s.status === 'changed' && <small>{t('来源已变更', 'Changed')}</small>}
                          {s.type === 'annotation' && (
                            <small>
                              {t('原文 → 信息 → AI 标注与改写', 'Original → Info → AI annotations')}
                            </small>
                          )}
                        </div>
                        {!phone && (
                          <MoreActions label={t('更多操作', 'More actions') + ' · ' + s.title}>
                            <button
                              onClick={() =>
                                open(
                                  'State',
                                  t('解除关联', 'Unlink') + ' · ' + s.title,
                                  undefined,
                                  undefined,
                                  {
                                    op: 'unlinkSource',
                                    key: s.key,
                                  },
                                )
                              }
                            >
                              {t('解除关联', 'Unlink')}
                            </button>
                          </MoreActions>
                        )}
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <div className="pl-heading">
                      <div className="pl-line">
                        <h2>{m.focus || y.theme || monthTitle}</h2>
                        {editable && (
                          <button
                            onClick={() =>
                              open('Month', t('本月方向', 'Focus'), {
                                focus: m.focus,
                                selectionHint: m.selectionHint,
                              })
                            }
                          >
                            {t('编辑方向', 'Edit focus')}
                          </button>
                        )}
                      </div>
                      {m.selectionHint && <p>{m.selectionHint}</p>}
                      {m.milestones.map((s) => (
                        <p key={s.key}>
                          <small>
                            {s.fromMonth}–{s.toMonth}
                            {t(' 月', '')}
                          </small>
                          　{s.title} {s.note}
                        </p>
                      ))}
                    </div>
                    <div className="pl-section-head">
                      <h3>{t('本月安排', 'Scheduled')}</h3>
                      {editable && addItem}
                    </div>
                    {!m.items.length && <p>{t('本月还没安排', 'No items scheduled')}</p>}
                    {m.items.filter((i) => !ended(i)).map(line)}
                    {m.items.some(ended) && (
                      <details>
                        <summary>
                          {t('已结束', 'Finished')} · {m.items.filter(ended).length}
                        </summary>
                        {m.items.filter(ended).map(line)}
                      </details>
                    )}
                    {y.goals.some((g) => g.target) && (
                      <h3 className="pl-stats-title">{t('本月实际', 'Actual this month')}</h3>
                    )}
                    <div className="pl-stats">
                      {y.goals
                        .filter((g) => g.target)
                        .map((g) => (
                          <button key={g.key} onClick={() => evidence(g)}>
                            <span>
                              {g.title}
                              {g.basisBreakdown?.find((b) => b.month === month)?.candidates > 0 && (
                                <small className="pl-candidates">
                                  {g.basisBreakdown.find((b) => b.month === month).candidates}{' '}
                                  {t('篇候选', 'candidates')}
                                </small>
                              )}
                            </span>
                            <strong>
                              {m.actual[g.key]} {g.unit}
                            </strong>
                          </button>
                        ))}
                    </div>
                  </>
                )}
                {!phone && (
                  <p className="pl-history">
                    <button
                      onClick={() =>
                        run(async () => log((await pages(rpc, 'history', { ...header, revision })).items))
                      }
                    >
                      {t('查看调整记录', 'History')} · v{revision}
                    </button>
                  </p>
                )}
                {history?.map((h) => (
                  <details key={h.revision}>
                    <summary>
                      v{h.revision} · {h.reason} · {h.actor} · {new Date(h.at).toLocaleString()}
                    </summary>
                    <button
                      onClick={() =>
                        run(async () => {
                          const v = await tool(rpc, 'history', { ...header, entryRevision: h.revision });
                          log(history.map((x) => (x === h ? v.items[0] : x)));
                        })
                      }
                    >
                      {t('查看差异', 'Changes')}
                    </button>
                    {h.changes?.map((x) => (
                      <pre key={x.key}>
                        {JSON.stringify(x.before)} → {JSON.stringify(x.after)}
                      </pre>
                    ))}
                  </details>
                ))}
              </>
            )}
          </>
        )}
        {details && (
          <Evidence
            {...{
              details,
              save,
              source,
              t,
              phone,
              standalone: info.standalone,
              error,
              month,
              rpc,
              libraryId,
              busy,
            }}
            close={() => show(null)}
          />
        )}
        {edit && (
          <div className="pl-overlay">
            <section role="dialog" aria-label={edit.label}>
              <button
                disabled={busy}
                onClick={() => {
                  form(null);
                  fail('');
                }}
              >
                {t('返回', 'Back')}
              </button>
              <h2>{edit.label}</h2>
              {edit.type === 'Import' ? (
                <PlanImport {...{ rpc, t, libraryId, plan: edit.base, save, busy }} />
              ) : (
                <PlanEditor
                  {...{
                    rpc,
                    t,
                    libraryId,
                    edit,
                    plan: edit.base,
                    month,
                    save,
                    busy,
                    phone,
                    standalone: info.standalone,
                  }}
                />
              )}
              {error && <p role="alert">{error}</p>}
              {data && revision !== edit.revision && (
                <details open>
                  <summary>
                    {t('版本变化，请对照后重新编辑', 'Version changed. Review before editing.')}
                  </summary>
                  <pre>{JSON.stringify(plan, null, 2)}</pre>
                </details>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
function Evidence({
  details: { g, i, items, period },
  save,
  source,
  t,
  close,
  error,
  month,
  rpc,
  libraryId,
  busy,
  phone,
  standalone,
}) {
  const writing = ['essay', 'reflection'].includes(g?.metric);

  const candidates = items.filter((e) => writing && e.candidate).sort((a, b) => b.day.localeCompare(a.day));
  const counted = items.filter((e) => !(writing && e.candidate) && e.op !== 'start');
  const labels = {
    exercise: t('按运动日估算，含人工调整', 'Exercise days plus adjustments'),
    freewrite: t('每份有日期的个人自由书写计一次', 'One per dated personal freewrite'),
    essay: t('独立完成并发表后确认', 'Confirm independently published work'),
    reflection: t('独立成篇后确认', 'Confirm independent essays'),
    book: t('按实际读完月份计入', 'By actual completion month'),
    inquiry: t('确认已深入研究的问题', 'Confirmed research'),
  };
  return (
    <div className="pl-overlay">
      <section role="dialog">
        <button onClick={close}>{t('返回', 'Back')}</button>
        <h2>
          {g?.title || i?.title} {period && <small> · {period}</small>}
        </h2>
        {error && <p role="alert">{error}</p>}
        {writing ? (
          <PlanWorks
            {...{ g, i, candidates, period, month, source, save, t, phone, standalone, rpc, libraryId, busy }}
          />
        ) : (
          <p>{labels[g?.metric] || t('手工计数', 'Manual count')}</p>
        )}
        {g?.target && (
          <details>
            <summary>{t('全年分月明细', 'Year breakdown')}</summary>
            <p>
              {g.unallocated < 0 ? t('正式安排超出', 'Excess') : t('未安排', 'Unallocated')} ·{' '}
              {Math.abs(g.unallocated)} {g.unit}
            </p>
            <small>
              {t(
                '月份 · 实际（原始值，调整） · 正式 · 建议',
                'Month · Actual (raw, adjustment) · Planned · Suggested',
              )}
            </small>
            {g.basisBreakdown.map((b) => (
              <div key={b.month}>
                {b.month}　{b.actual} ({b.raw}, {b.delta})　{b.planned ?? '—'}　{b.suggested ?? '—'}{' '}
                {b.needsReview && t('需核对', 'Check')}
              </div>
            ))}
          </details>
        )}
        <h3>{t('计入明细与调整', 'Progress and adjustments')}</h3>
        {!counted.length && <p>{t('暂无计入记录', 'Nothing counted yet')}</p>}
        {counted.map((e, n) => (
          <div key={n} className="pl-row">
            {e.day || e.month} · {e.label || e.reason}{' '}
            {e.excluded
              ? t('已排除', 'Excluded')
              : e.amount
                ? (e.amount > 0 ? '+' : '') + e.amount
                : t('未计入', 'Not counted')}{' '}
            {e.candidate ? t('候选', 'Candidate') : ''}{' '}
            {e.sourceStatus && e.sourceStatus !== 'current' && t('来源已变化', 'Source changed')}
            {writing && e.op === 'confirm' && !e.source && e.note && /^https?:\/\//i.test(e.note) && (
              <small className="pl-work-url">{e.note}</small>
            )}
            {(e.sourceId || e.source) && (
              <button onClick={() => source(e.source || { id: e.sourceId })}>{t('原文', 'Open')}</button>
            )}
            {e.sourceId && !e.candidate && (
              <button
                onClick={() =>
                  save(
                    { op: 'exclude', goalKey: g.key, sourceId: e.sourceId, excluded: !e.excluded },
                    e.excluded ? '恢复计数' : '排除依据',
                  )
                }
              >
                {e.excluded ? t('恢复计数', 'Include') : t('排除', 'Exclude')}
              </button>
            )}
            {e.op === 'confirm' && (
              <button
                onClick={() =>
                  save({ op: 'revoke', goalKey: g.key, evidenceKey: e.evidenceKey }, t('撤销确认', 'Revoke'))
                }
              >
                {t('撤销', 'Revoke')}
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
