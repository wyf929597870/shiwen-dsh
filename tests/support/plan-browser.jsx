import React from 'react';
import { createRoot } from 'react-dom/client';
import { PlansPage, HomeMonthPlan } from '../../plugins/workbench/src/PlansPage.jsx';
import css from '../../plugins/workbench/src/plans.css';
const small = location.search === '?375';
document.head.appendChild(document.createElement('style')).textContent =
  css +
  ' body{margin:0;color-scheme:' +
  (small ? 'dark' : 'light') +
  '} #root{width:' +
  (small ? '375px' : '100%') +
  '}';
const rpc = async (method, args) => {
  const r = await (await fetch('/', { method: 'POST', body: JSON.stringify({ method, args }) })).json();
  if (r.error) throw Error(r.error);
  return r;
};
const t = (a) => a;
const root = createRoot(document.getElementById('root'));
const wait = async (fn, msg) => {
  for (let j = 0; j < 160; j++) {
    const x = fn();
    if (x) return x;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw Error(msg + ' ' + document.querySelector('#root').innerText);
};
const button = (text) =>
  wait(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text)), text);
const click = async (text) => (await button(text)).click();
async function run() {
  let opened;
  root.render(
    <PlansPage
      {...{ rpc, t }}
      phone={small}
      onSource={(s) => {
        opened = s.id;
      }}
    />,
  );
  await click('札记');
  await click('合成笔记');
  await wait(() => opened, 'source did not open');
  [...document.querySelectorAll('.pl-work')]
    .find((r) => r.innerText.includes('合成笔记'))
    .querySelector(':scope > button')
    .click();
  const form = await wait(() => document.querySelector('form'), 'confirmation missing');
  if (!form.innerText.includes('合成笔记') || !form.innerText.includes('已独立成篇') || form.checkValidity())
    throw Error('expected named source and required confirmation');
  form.querySelector('input[type=checkbox]').click();
  form.querySelector('button.pl-primary').click();
  await wait(
    () =>
      !document.querySelector('[role=dialog]') &&
      document.querySelectorAll('.pl-stats strong')[1]?.textContent.includes('1'),
    'confirmation failed',
  );
  await click('札记');
  await click('撤销');
  await wait(
    () =>
      !document.querySelector('[role=dialog]') &&
      document.querySelectorAll('.pl-stats strong')[1]?.textContent.includes('0'),
    'candidate did not return',
  );
  for (const [goal, kind] of [
    ['随笔', '文章'],
    ['札记', '札记'],
  ]) {
    await click(goal);
    await button('关联拾文' + kind);
    const panel = document.querySelector('.pl-works');
    if (
      !panel.querySelector('button[aria-pressed=true]').textContent.includes('关联拾文') ||
      panel.querySelector('input[type=url]')
    )
      throw Error('not library mode');
    if (kind === '文章') {
      if (!panel.textContent.includes('合成文章') || panel.textContent.includes('合成笔记'))
        throw Error('wrong article candidates');
      await click('选择');
      await wait(() => panel.querySelector('form'), 'article selection');
      if (!panel.innerText.includes('已独立完成并发表') || panel.querySelector('input[type=text]'))
        throw Error('unexpected fields');
    }
    await click('登记外部' + kind);
    const link = await wait(() => panel.querySelector('input[type=url]'), 'external link missing');
    const label = panel.querySelector('form input:not([type])');
    if (
      !label ||
      link.required ||
      panel.innerText.includes('唯一标识') ||
      panel.innerText.includes('调整原因') ||
      panel.querySelector('.pl-work')
    )
      throw Error('mixed entry modes');
    const fill = (input, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    fill(label, '外部合成' + kind);
    if (kind === '文章') fill(link, 'https://example.org/' + 'x'.repeat(130));
    panel.querySelector('input[type=checkbox]').click();
    panel.querySelector('button.pl-primary').click();
    await wait(
      () =>
        !document.querySelector('[role=dialog]') &&
        document.querySelectorAll('.pl-stats strong')[kind === '文章' ? 0 : 1]?.textContent.includes('1'),
      'external confirmation',
    );
    await click(goal);
    await wait(
      () => document.querySelector('[role=dialog]')?.textContent.includes('外部合成' + kind),
      'external label',
    );
    await click('撤销');
    await wait(
      () =>
        !document.querySelector('[role=dialog]') &&
        document.querySelectorAll('.pl-stats strong')[kind === '文章' ? 0 : 1]?.textContent.includes('0'),
      'revoke external',
    );
  }

  await click('添加月项');
  const input = await wait(() => document.querySelector('form input'), 'no title');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
    input,
    '合成月项' + (small ? '乙' : '甲'),
  );
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await click('保存');
  await wait(() => document.querySelector('[data-item]') && !document.querySelector('form'), 'save');
  const more = document.querySelector('[data-item] .pl-more > button');
  if (!more || document.querySelector('.pl-actions')) throw Error('Expected a closed actions menu');
  more.click();
  await wait(() => document.querySelector('.pl-actions [data-state="paused"]'), 'missing pause');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await wait(() => !document.querySelector('.pl-actions') && document.activeElement === more, 'escape');
  if (document.querySelector('.pl-scroll').scrollWidth > document.querySelector('.pl-scroll').clientWidth + 1)
    throw Error('Plan overflow');
  await click('年度计划');
  await button('编辑年度');
  await click('回到本月');
  await wait(() => document.querySelector('[data-item]'), 'return');
  root.render(<HomeMonthPlan {...{ rpc, t }} />);
  await button('合成月项' + (small ? '乙' : '甲'));
  if (document.querySelector('#root').scrollWidth > document.querySelector('#root').clientWidth + 1)
    throw Error('overflow');
}
run().then(
  () => (document.querySelector('#result').textContent = 'passed'),
  (e) => (document.querySelector('#result').textContent = e.message),
);
