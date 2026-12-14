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
  root.render(<PlansPage {...{ rpc, t }} />);
  await click('添加月项');
  const input = await wait(() => document.querySelector('form input'), 'no title');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
    input,
    '合成月项' + (small ? '乙' : '甲'),
  );
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await click('保存');
  await wait(() => document.querySelector('[data-item]') && !document.querySelector('form'), 'save');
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
