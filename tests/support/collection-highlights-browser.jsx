import React from 'react';
import {createRoot} from 'react-dom/client';
import {apply} from '../../plugins/workbench/src/client.jsx';
const reporter={onUncaughtError:e=>{document.querySelector('#result').dataset.error=String(e.stack||e);}};
import {RecordPanel} from '../../android/web/RecordPanel.jsx';

const libraryId='test-library';
const record={id:'collection',kind:'web',title:'阅读测试',revision:1,sourceLibraryId:libraryId,markdown:'第一段：同一句话。\n\n第二段：**同一句**话。'+'\n\n阅读测试段落。'.repeat(70)};
const highlights=new Map();
export const isNative=true;
export const leaveApp=()=>{};
export const bootstrap=async()=>({libraryId});
export async function call(method,args={}) {
  if(method==='collectionHighlights')return {result:await call(args.method,args.args)};
  if(method==='highlightSave') {highlights.set(args.row.id,args.row);return args.row;}
  if(method==='highlightList')return [...highlights.values()].filter(r=>!r.deleted);
  if(method==='readMarkdown'||method==='recordRead')return record;
  if(method==='snapshot')return {records:[record]};
  if(method==='recordList')return {items:[record]};
  if(method==='themeContext')return {libraryId};
  if(method==='annotationList'||method==='recordThemes')return [];
  if(method==='workbenchDraft')return null;
  return {items:[],recordIds:[],draft:null};
}
window.fetch=async(url,options)=>{const {method,args}=JSON.parse(options.body);return {ok:true,json:async()=>({result:await call(method,args)})};};
let Desktop;
apply({locale:{subscribe:()=>()=>{},getSnapshot:()=>({active:'zh'})},uiWorkspace:{},layout:{},effect:fn=>fn(),
  slots:{inject:(_,fn)=>fn(),register:(config,component)=>{if(config.key==='shiwen-collections')Desktop=component;}}});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,name) {for(let i=0;i<100;i++){const value=read();if(value)return value;await wait(20);}throw Error(name+' '+document.querySelector('#root').innerText.slice(-700)+' '+document.querySelector('#result').dataset.error);}
const button=name=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===name&&b.getClientRects().length);
const check=(ok,label)=>{if(!ok)throw Error(label);};
async function run() {
  let root=createRoot(document.querySelector('#root'),reporter);
  async function open(phone) {
    root.unmount();root=createRoot(document.querySelector('#root'),reporter);
    root.render(phone?<RecordPanel libraryId={libraryId} mode="collections" arrivalId={record.id}/>:<Desktop/>);
    if(!phone)(await until(()=>document.querySelector('[data-material-index]'),'desktop article list')).click();
    await until(()=>document.querySelector('.sw-highlights'),'reader actions');
    await wait(80);
  }
  await open(false);
  const article=document.querySelector('.sw-markdown');
  const second=article.querySelectorAll('p')[1];
  const range=document.createRange();
  range.setStart(second.querySelector('strong').firstChild,0);
  range.setEnd(second.lastChild,1);
  window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  (await until(()=>button('划线'),'selected text toolbar')).click();
  const mark=await until(()=>article.querySelector('mark'),'saved highlight');
  check(mark.closest('p')===second && second.querySelectorAll('mark').length===2,'wrong duplicate or incomplete formatted selection');
  mark.click();
  const note=await until(()=>document.querySelector('dialog[open] textarea'),'note editor');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'读这句时想到的事');
  note.dispatchEvent(new Event('input',{bubbles:true}));
  button('保存想法').click();
  await until(()=>[...highlights.values()][0]?.note==='读这句时想到的事','note persisted');
  const pane=article.closest('.sw-detail');
  pane.scrollTop=pane.scrollHeight/2;
  await wait(50);
  const entry=pane.querySelector('.sw-detail-head .sw-highlight-entry');
  const entryBox=entry.getBoundingClientRect(),infoBox=pane.querySelector('.sw-info-trigger').getBoundingClientRect();
  check(pane.scrollTop>200 && second.getBoundingClientRect().bottom<0,'article must be scrolled past its title');
  check(entryBox.right<=infoBox.left && Math.abs(entryBox.top-infoBox.top)<5 && document.elementFromPoint(entryBox.x+entryBox.width/2,entryBox.y+entryBox.height/2)===entry,'sticky desktop highlights button');
  entry.click();
  (await until(()=>button('同一句话'),'desktop list after scrolling')).click();
  await until(()=>document.activeElement.matches('mark[data-passage-ids]') && document.activeElement.closest('p')===second && document.activeElement.getBoundingClientRect().top>=0,'desktop jump from sticky toolbar');
  record.markdown='新加的一段。\n\n'+record.markdown;
  await open(true);
  (await until(()=>button('本篇划线 · 1'),'phone list')).click();
  const quote=await until(()=>button('同一句话'),'rendered quote');
  check(document.querySelector('dialog[open]').textContent.includes('读这句时想到的事'),'phone note missing');
  quote.click();
  await until(()=>document.activeElement.matches('mark[data-passage-ids]'),'jump focus');
  check(document.activeElement.closest('p').textContent.startsWith('第二段'),'jumped to wrong occurrence');
  document.activeElement.click();
  (await until(()=>button('取消划线'),'delete button')).click();
  await until(()=>!document.querySelector('mark[data-passage-ids]'),'mark removed');
  const phoneText=document.querySelector('.markdown-view p').firstChild;
  const phoneRange=document.createRange();phoneRange.selectNodeContents(phoneText);
  window.getSelection().removeAllRanges();window.getSelection().addRange(phoneRange);
  (await until(()=>button('划线'),'phone selection')).click();
  await until(()=>document.querySelector('.markdown-view mark'),'phone save');
  await open(false);
  await until(()=>article!==document.querySelector('.sw-markdown')&&document.querySelector('.sw-markdown mark')?.textContent==='新加的一段。','desktop reopen');
  record.markdown='整篇已重新编写。';
  await open(false);
  (await until(()=>button('本篇划线 · 1'),'orphan list')).click();
  const missing=await until(()=>button('新加的一段。'),'stored quote after rewrite');
  check(missing.disabled && document.querySelector('dialog[open]').textContent.includes('暂时无法定位'),'lost quote should remain readable');
  check(!document.querySelector('.sw-markdown mark'),'marker incorrectly attached to rewritten article');
}
run().then(()=>document.querySelector('#result').textContent='passed').catch(e=>document.querySelector('#result').textContent=e.stack);
