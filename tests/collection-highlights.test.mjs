import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore} from '../plugins/library/legacy/store.mjs';
import {createMobileSyncAdapter} from '../plugins/mobile/src/sync-adapter.mjs';
import {locatePassage} from '../plugins/workbench/src/highlight-passages.mjs';

test('highlights survive reopen, sync, backup and independent body edits',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'shiwen-highlights-'));
  const path=join(dir,'db');
  let store=createStore(path);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.save({kind:'web',body:'开头\n这是原句。'});
  const version=i=>String(1700000000000+i)+'-'+randomUUID();
  const row={recordId:record.id,id:randomUUID(),start:3,quote:'这是原句',prefix:'开头\n',suffix:'。',note:'',deleted:false,version:version(1)};
  store.highlights.save({row});
  store.close();store=createStore(path);
  const list=()=>store.highlights.list({recordId:record.id});
  assert.deepEqual(list(),[row]);
  store.paths={library:dir};
  const host=createMobileSyncAdapter({ctx:{connection:{browserPeer:{id:'test'}}},library:store});
  t.after(()=>host.close());
  const deviceId=randomUUID();
  const {libraryId,epoch,capabilities}=await host.execute('identity',{deviceId,protocolVersion:'1.0.0-draft.3'});
  assert.equal(capabilities.collectionHighlights,true);
  const call=(name,args)=>host.execute(name,{libraryId,epoch,deviceId,...args});
  const page=await call('highlightChanges',{});
  assert.deepEqual(page.items,[row]);
  const edited={...row,note:'我想再看。',version:version(2)};
  assert.deepEqual(await call('highlightMerge',{row:edited}),edited);
  assert.deepEqual(await call('highlightMerge',{row}),edited);
  assert.deepEqual(await call('highlightChanges',{after:page.next}).then(r=>r.items),[edited]);
  assert.throws(()=>store.highlights.save({row:{...edited,version:version(3)},expectedVersion:row.version}),/划线已变化/);
  assert.equal(store.get(record.id).revision,record.revision);
  store.updateRecord({id:record.id,revision:record.revision,body:'新增一段\n开头\n这是原句。'});
  const backup=store.exportBackup();
  const removed={...edited,deleted:true,version:version(4)};
  store.highlights.save({row:removed,expectedVersion:edited.version});
  assert.deepEqual(await call('highlightMerge',{row:edited}),removed);
  assert.deepEqual(list(),[]);
  store.restoreBackup(backup);
  assert.deepEqual(list(),[edited]);
  await assert.rejects(call('highlightChanges',{libraryId:randomUUID()}));
});

test('relocates formatted passages using surrounding text and rejects ambiguous or missing matches',()=>{
  const original='甲 相同 乙 相同 丙';
  const row={quote:'相同',start:7,prefix:'甲 相同 乙 ',suffix:' 丙'};
  assert.equal(locatePassage(original,row),7);
  assert.equal(locatePassage('序言\n'+original,row),10);
  assert.equal(locatePassage('空白',row),-1);
  assert.equal(locatePassage('相同。相同。',{...row,start:88,prefix:'',suffix:''}),-1);
});

test('workbench highlight reads and writes require the owner and the original library',async t=>{
  const {apply}=await import('../plugins/workbench/src/index.mjs');
  const dir=mkdtempSync(join(tmpdir(),'shiwen-highlight-route-'));
  const store=createStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const owner={};let peer=owner,route;
  apply({shiwenLibrary:store,effect:fn=>fn(),connection:{browserPeer:owner,admit:()=>({peer}),fetch:{register:value=>{route=value;return()=>{};}}}});
  const rpc=async(method,args)=>{
    const response=await route.fetch(new Request('http://localhost/api/shiwen',{method:'POST',body:JSON.stringify({method,args})}));
    return {status:response.status,...await response.json()};
  };
  const record=store.save({kind:'reference',body:'原文'});
  const original=(await rpc('readMarkdown',{id:record.id})).result;
  const context={recordId:record.id,expectedLibraryId:original.sourceLibraryId};
  const row={recordId:record.id,id:randomUUID(),version:Date.now()+'-'+randomUUID(),quote:'原文',prefix:'',suffix:'',start:0,note:'',deleted:false};
  assert.equal((await rpc('highlightSave',{...context,row,expectedVersion:null})).status,200);
  assert.deepEqual((await rpc('highlightList',context)).result,[row]);
  assert.equal((await rpc('highlightList',{...context,expectedLibraryId:'other'})).status,400);
  peer={};
  assert.equal((await rpc('highlightList',context)).status,403);
  assert.equal((await rpc('highlightSave',{...context,row})).status,403);
});
