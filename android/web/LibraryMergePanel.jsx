import React,{useEffect,useState} from 'react';
import {call} from '../bridge/library.mjs';
import {useI18n} from './i18n.js';
import {MessageDialog} from './MessageDialog.jsx';

export function LibraryMergePanel({libraryId,node,onClose,onLibraryChange}){
  const {t}=useI18n();
  const [inspection,setInspection]=useState(null),[task,setTask]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const args={libraryId,nodeId:node.id,configRevision:node.configRevision};
  useEffect(()=>{
    let live=true;
    call('recoveryInspect',args).then(value=>{
      if(!live)return;
      setInspection(value);
      if(value.activeTask?.mode==='merge'&&value.activeTask.nodeId===node.id&&value.activeTask.state!=='cancelled')setTask(value.activeTask);
    }).catch(e=>{if(live)setError(e.message);});
    return()=>{live=false;};
  },[libraryId,node.id,node.configRevision]);
  useEffect(()=>{
    if(!task||['completed','cancelled','failed'].includes(task.state))return;
    let live=true,timer;
    async function poll(){
      try{
        const result=await call('recoveryProgress',{...args,taskId:task.taskId});
        if(live){setTask(result);setError('');}
      }catch(e){if(live)setError(e.message);}
      if(live)timer=setTimeout(poll,1200);
    }
    poll();
    return()=>{live=false;clearTimeout(timer);};
  },[task?.taskId,task?.state,libraryId,node.id,node.configRevision]);
  async function act(fn){
    setBusy(true);setError('');
    try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const start=()=>act(async()=>setTask(await call('recoveryStart',{...args,mode:'merge',expectedTarget:inspection.target})));
  const source=inspection?.source,target=inspection?.target;
  const phases={freeze:t('正在固定手机快照','Preparing phone snapshot'),transfer:t('正在上传资料','Uploading library'),attachments:t('正在校验和上传附件','Verifying and uploading files'),'local-alignment':t('正在下载并校验合并后的资料库','Downloading and verifying merged library')};
  return <MessageDialog title={t('合并手机与电脑资料库','Merge phone and computer libraries')} closeLabel={t('关闭','Close')} onClose={onClose}>
    <p>{node.name} · {node.baseUrl}</p>
    {!inspection&&!error&&<p role="status">{t('正在检查两端资料库和附件…','Checking both libraries and files…')}</p>}
    {source&&<p>{t('手机','Phone')} · {source.counts.records} {t('条记录','records')} · {source.counts.versions} {t('个版本','versions')} · {source.counts.attachments} {t('个附件','files')}</p>}
    {target&&<p>{t('电脑','Computer')} · {target.recordCount} {t('条记录','records')}</p>}
    {target?.journalOverlaps&&<p>{t('同日日记','Shared journal dates')} · {target.journalOverlaps.length?target.journalOverlaps.join('、'):t('无','None')}</p>}
    {target?.syncedDevices!=null&&<p>{t('其他同步过电脑库的设备','Other synced devices')} · {target.syncedDevices}　{t('手机附件','Phone files')} · {(source.attachmentBytes/1048576).toFixed(1)} MiB　{t('手机回收站','Phone trash')} · {source.trash}</p>}
    {inspection&&!task&&(inspection.allowedModes.includes('merge')&&source.integrity==='complete'?<>
      <p>{t('手机记录、历史、附件、主题、划线和待探索记录将加入电脑资料库。同一天的日记会追加到电脑原篇。已连接电脑库的设备也能同步这些内容。','Phone records, history, files, topics, highlights and exploration records will join the computer library. Same-day journal entries are appended to the computer journal. Paired devices can sync the merged content.')}</p>
      <p>{t('手机原库将保留为只读归档。设备草稿和会话可在原库查看。','The original library remains a read-only archive. Device drafts and conversations stay there.')}</p>
      <button className="primary" disabled={busy} onClick={start}>{t('确认合并到电脑资料库','Merge into computer library')}</button>
    </>:<p>{source.missingAttachments?t('请先补齐手机原库缺失的附件。','Restore missing phone files first.'):t('需要两个不同的非空资料库、独立手机库，以及支持合并的电脑端拾文。','Merge requires distinct nonempty libraries, a standalone phone library and a compatible computer.')}</p>)}
    {task&&<div role="status">
      {task.state==='completed'?<><p>{t('合并完成，手机离线副本已就绪。','Merge complete. The offline phone copy is ready.')}</p>
        <button className="primary" disabled={busy} onClick={()=>act(async()=>{const ctx=await call('librarySelect',{libraryId:task.destinationLibraryId});await onLibraryChange(ctx);onClose();})}>{t('打开合并后的资料库','Open merged library')}</button></>
        :task.state==='failed'?<><p>{task.error}</p><button className="chip" disabled={busy} onClick={start}>{t('继续原任务','Resume transfer')}</button>
        </>
        :task.state==='cancelled'?<p>{t('合并已取消，手机原库可继续使用。','Merge cancelled. The source library is available.')}</p>:<p>{phases[task.phase]||t('正在准备合并…','Preparing merge…')} {task.total!=null&&`${task.completed} / ${task.total}`}</p>}
      {!task.destinationLibraryId&&!['completed','cancelled'].includes(task.state)&&<button className="chip" disabled={busy||task.state==='cancelling'} onClick={()=>act(async()=>setTask(await call('mergeCancel',{...args,taskId:task.taskId})))}>
        {t('取消合并并解锁原库','Cancel merge and unlock source')}</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
  </MessageDialog>;
}
