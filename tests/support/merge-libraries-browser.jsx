import React from '../../android/node_modules/react/index.js';
import {createRoot} from '../../android/node_modules/react-dom/client.js';
import {LibraryReplicaPanel} from '../../android/web/LibraryReplicaPanel.jsx';

export const isNative=true;
const node={id:'node',name:'电脑',baseUrl:'http://localhost',configRevision:'saved-binding',authenticated:true};
const target={libraryId:'desktop',recordCount:1,journalOverlaps:['2026-11-30'],syncedDevices:1};
let starts=0,selected='';
export async function call(method,args){
  switch(method){
    case 'libraryList':return {items:[{libraryId:'phone',name:'手机'}]};
    case 'syncStatus':return {role:'standalone',pendingCount:0,conflictCount:0};
    case 'librarySettingsGet':return {};
    case 'syncConflicts':return {items:[]};
    case 'recoveryInspect':return {allowedModes:['merge'],target,source:{integrity:'complete',counts:{records:2,versions:3,attachments:1},attachmentBytes:512,trash:0}};
    case 'recoveryStart':
      if(args.expectedTarget!==target||args.configRevision!==node.configRevision||args.mode!=='merge')throw Error('Unreviewed target');
      starts++;return {taskId:'job',state:'queued'};
    case 'recoveryProgress':return {taskId:'job',state:'completed',destinationLibraryId:'desktop'};
    case 'librarySelect':return {libraryId:args.libraryId};
    default:throw Error('Unexpected method '+method);
  }
}
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
async function click(label){
  for(let i=0;i<150;i++){
    const b=button(label);if(b&&!b.disabled){b.click();return;}
    await new Promise(r=>setTimeout(r,10));
  }
  throw Error('Missing '+label);
}
createRoot(document.getElementById('root')).render(<LibraryReplicaPanel ready libraryId="phone" libraryContext={{role:'standalone'}} nodes={[node]} onLibraryChange={ctx=>{selected=ctx.libraryId;}}/>);
(async()=>{
  await click('连接电脑资料库');await click('合并资料库');
  await click('确认合并到电脑资料库');
  await click('打开合并后的资料库');
  await new Promise(r=>setTimeout(r,0));
  if(starts!==1||selected!=='desktop')throw Error('Merged library selection failed');
  document.querySelector('#result').textContent=JSON.stringify({passed:true});
})().catch(error=>{document.querySelector('#result').textContent=JSON.stringify({error:error.message});});
