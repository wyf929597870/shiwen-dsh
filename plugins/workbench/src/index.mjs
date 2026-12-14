import {planTools} from '../../../integration/plans.mjs';
import {explorationTools} from '../../../integration/exploration.mjs';
import {assistTools} from '../../../integration/recommendations.mjs';
import {markdownSegments,markdownSource,updateMarkdownDoc} from '../../library/legacy/markdown.mjs';
import {plainDoc} from '../../library/legacy/content.mjs';
import {readSessionMessages} from '../../library/src/session-messages.mjs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {inspectLegacy,importLegacyToStore} from '../../library/src/migrate.mjs';
import {browserAccess} from './browser-access.mjs';
import {createProfileSnapshot} from '../../mobile/src/profile-adapter.mjs';
import {createManagementAdapter} from '../../mobile/src/management-adapter.mjs';
import {createRemoteSessionsAdapter} from '../../mobile/src/remote-sessions-adapter.mjs';
import {createMobileSyncAdapter} from '../../mobile/src/sync-adapter.mjs';
export const inject=['connection','shiwenLibrary','sessionQuery','shiwenExternal'];
const ownerMethods=new Set([...Object.keys(planTools),'planMaterial','backgroundActivity','highlightList','highlightSave','explorationRecordSearch',...Object.keys(explorationTools),...Object.keys(assistTools),'reviewSource','reviewFollowups','contentSearch','contentSearchStatus','contentSearchEnable','contentSearchRebuild','relatedArticles','recordNeighborhood','recordRelationAdd','recordRelationRemove','themeWeekRead','themeWeekStart','themeWeekWrite','themeContext','themeList','themeRead','themeSave','themeDelete','themeMemberAdd','themeMemberRemove','recordThemes','readingNoteList','readingNoteSave','removedRecords','mobileAgentProfile','agentState','agentDocumentSave','memorySave','memoryDelete','memoryDecide',
  'externalStatus','externalClientCreate','externalClientRevoke','mobileManagement','mobileSync','mobileSessions',
  'readImage','stageImage','discardStagedImages','workbenchSaveReceipt','workbenchDraft','originalVersionInfo','annotationList','annotationRead','annotationCreate','annotationUpdate','annotationDelete','annotationRestore','reviewPreview','correctRecordOrigin','exportDocumentBundle']);
export function apply(ctx){
  const management=createManagementAdapter(ctx);
  const mobileSessions=createRemoteSessionsAdapter({ctx,library:ctx.shiwenLibrary});
  const mobileSync=createMobileSyncAdapter({ctx,library:ctx.shiwenLibrary});
  ctx.effect(()=>()=>mobileSessions.close());
  ctx.effect(()=>()=>mobileSync.close());
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/shiwen',methods:['POST'],requestBody:'buffered',async fetch(request){
    let method,args;
    try{
      ({method,args}=await request.json());
      if(ownerMethods.has(method)||(method==='saveMarkdown'&&args?.imageIds?.length)){
        const admission=ctx.connection.admit(request);
        if('rejection' in admission||admission.peer!==ctx.connection.browserPeer){
          return Response.json({error:'Authenticated owner session required'},
            {status:'rejection' in admission?admission.rejection:403,headers:{'Cache-Control':'no-store'}});
        }
      }
      const library=ctx.shiwenLibrary;
      let result;
      if(Object.hasOwn(planTools,method))result=library.plans.call(method,args,'owner');
      else if(method==='planMaterial')result=library.plans.material(args);
      else if(method==='highlightList'||method==='highlightSave'){
        if(args.expectedLibraryId!==library.themeContext().libraryId)throw Error('资料库已切换，请重新打开收藏');
        result=method==='highlightList'?library.highlights.list(args):library.highlights.save(args);
      }else if(method==='explorationRecordSearch'){
        if(args.expectedLibraryId!==library.themeContext().libraryId)throw Error('资料库已切换，请重新选择');
        result=library.searchRecords({query:args.query,offset:args.offset,limit:20});
        result.items=result.items.map(item=>({...item,revision:library.get(item.id).revision}));
      }else if(Object.hasOwn(explorationTools,method)){
        result=library.exploration.call(method,args??{});
      }else if(Object.hasOwn(assistTools,method)){
        result=await library.assist.call(method,args??{});
      }else if(method==='reviewFollowups'){
        const selection=ctx.get('agentDefaultModel')?.currentSelection();
        const llm=ctx.get('llm');
        if(!selection?.model||!selection.provider||!llm)throw Error('请先在 DSH 设置中配置默认模型 / Configure a default model in DSH settings.');
        const {input,instruction}=args??{};
        if(typeof input!=='string'||!input.length||input.length>16000||typeof instruction!=='string'||instruction.length>1200)throw Error('无效的回顾请求 / Invalid review request');
        let text='',finished=false;
        for await(const chunk of llm.stream({...selection,maxTokens:1600,signal:AbortSignal.any([request.signal,AbortSignal.timeout(120_000)]),
          system:instruction,messages:[{role:'user',content:[{type:'text',text:input}]}]})){
          if(chunk.type==='text-delta')text+=chunk.text;
          if(chunk.type==='finish'){
            if(chunk.reason.kind!=='stop')throw Error(chunk.reason.failure?.message||'模型回复未完成 / Incomplete response');
            finished=true;
          }
        }
        if(!finished||!text.trim())throw Error('模型没有返回完整回复 / Empty or incomplete model reply');
        result={text,model:selection.model};
      }else if(method==='contentSearch'){
        result=await library.contentSearch.search(args);
      }else if(method==='backgroundActivity'){
        const {state,index}=library.contentSearch.status();
        result={state,index,exploration:library.exploration.discovery.activeMode()};
      }else if(method==='contentSearchStatus'){
        result=library.contentSearch.status();
      }else if(method==='contentSearchEnable'){
        void library.contentSearch.enable().catch(()=>{});result=library.contentSearch.status();
      }else if(method==='contentSearchRebuild'){
        result=await library.contentSearch.rebuild();
      }else if(method==='mobileManagement'){
        if(typeof args?.action!=='string')throw Object.assign(new Error('Management action is required'),{code:'INVALID_REQUEST'});
        result=await management.execute(args.action,args.args??{},request.signal);
      }else if(method==='mobileSync'){
        if(typeof args?.action!=='string'||!args.request||typeof args.request!=='object')throw Object.assign(new Error('Sync action and request are required'),{code:'VALIDATION_ERROR'});
        result={action:args.action,data:await mobileSync.execute(args.action,args.request,request.signal)};
      }else if(method==='mobileSessions'){
        if(typeof args?.action!=='string')throw Object.assign(new Error('Session action is required'),{code:'INVALID_REQUEST'});
        result=await mobileSessions.execute(args.action,args.args??{},request.signal);
      }else if(method==='mobileAgentProfile'){
        result=createProfileSnapshot(library.agentState(),{agentId:'shiwen'});
      }else if(method==='browserStatus'||method==='browserLogin'){
        if(method==='browserLogin'){
          // DSH exact Fetch routes do not pass their admitted Peer to the handler.
          // Resolve it from the original request through DSH, never from JSON fields.
          const admission=ctx.connection.admit(request);
          if('rejection' in admission||admission.peer!==ctx.connection.browserPeer){
            return Response.json({error:'仅浏览器会话可以获取登录地址 / Browser session required'},
              {status:'rejection' in admission?admission.rejection:403,headers:{'Cache-Control':'no-store'}});
          }
        }
        result=browserAccess(ctx,{login:method==='browserLogin'});
      }else if(method==='externalStatus'){
        result={...ctx.shiwenExternal.status(),clients:library.externalClients()};
      }else if(method==='externalClientCreate'){
        result=library.externalClientCreate(args);
      }else if(method==='externalClientRevoke'){
        result=library.externalClientRevoke(args);
      }else if(method==='legacyDefault'){
        const path=join(homedir(),'.config','shiwen','library','library.sqlite');result=existsSync(path)?path:'';
      }else if(method==='previewLegacy'){
        if(typeof args?.path!=='string'||args.path.length>4096)throw new Error('资料库路径无效');
        result=inspectLegacy(args.path);
      }else if(method==='importLegacy'){
        if(typeof args?.path!=='string'||args.path.length>4096)throw new Error('资料库路径无效');
        result=await importLegacyToStore({source:args.path,store:library,scratch:library.paths?.library??process.env.SHIWEN_DATA_DIR});
      }else if(method==='saveAssistantMessage'){
        const {sessionId,messageId}=args??{};
        const source=(await readSessionMessages(ctx,sessionId,request.signal)).find(m=>m.id===messageId&&m.role==='assistant');
        if(!source)throw new Error('消息不存在或尚未完成');
        request.signal.throwIfAborted();
        const operationId='message:'+createHash('sha256').update(sessionId+'\0'+messageId).digest('hex');
        const row=library.saveDsh({kind:'ai',body:source.body,origin:'ai',day:null,sessionId,messageId,role:'assistant',operationId});
        result={id:row.id,title:row.title};
      }else if(method==='exportDocumentBundle'){
        const {exportDocumentBundle}=await import('../../../integration/document-export.mjs');result=exportDocumentBundle(library,args);
      }else if(method==='annotationRead'){
        const row=library.annotationRead(args);result={...row,markdown:markdownSource(row.doc)};
      }else if(method==='reviewSource'){
        const row=library.get(args.id);
        if(!row||row.deleted||row.origin!=='personal')result={deleted:true};
        else result={id:row.id,title:row.title,origin:row.origin,revision:row.revision,contentDay:row.contentDay,
          sourceLibraryId:library.themeContext().libraryId,sources:markdownSegments(row.doc,row.origin)};
      }else if(method==='readMarkdown'){
        const row=library.get(args.id);if(!row||row.deleted)throw Object.assign(new Error('记录不存在'),{code:'RECORD_NOT_FOUND'});
        const admission=ctx.connection.admit?.(request);
        const sourceLibraryId=ctx.connection.browserPeer&&admission&&!('rejection' in admission)&&admission.peer===ctx.connection.browserPeer?library.themeContext().libraryId:undefined;
        result={...row,markdown:markdownSource(row.doc),dshSources:library.dshSources({id:row.id}),...(sourceLibraryId?{sourceLibraryId}:{})};
      }else if(method==='readingNoteSave'){
        result=library.readingNoteSave(args,{allOrigins:true});
      }else if(method==='readingNoteList'){
        const notes=library.readingNoteList({allOrigins:true}),sourceLibraryId=library.themeContext().libraryId;
        result={...notes,records:notes.records.map(row=>({...row,sourceLibraryId}))};
      }else if(method==='readImage'){
        const row=library.get(args.id);if(!row||row.deleted)throw new Error('记录不存在');
        const image=library.attachment({id:args.attachmentId});
        const mapped=row.importInfo?.links?.some(link=>link.attachment===args.attachmentId);
        if(!image||(image.record!==row.id&&!mapped))throw new Error('图片不存在');
        const bytes=Buffer.from(image.data,'base64');if(bytes.length>8*1024*1024)throw new Error('图片过大');
        const mime=bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii'))?'image/gif':bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP'?'image/webp':null;
        if(!mime)throw new Error('图片格式不支持');result={mime,dataBase64:bytes.toString('base64')};
      }else if(method==='stageImage'){
        result=library.stageWorkbenchImage({name:args.name,data:args.dataBase64});
      }else if(method==='discardStagedImages'){
        result=library.discardWorkbenchImages({ids:args.ids});
      }else if(method==='workbenchDraft'){
        result=library.workbenchDraft(args);
      }else if(method==='saveMarkdown'||method==='workbenchSaveReceipt'){
        if(args.expectedLibraryId!==undefined&&args.expectedLibraryId!==library.themeContext().libraryId)throw Error('资料库已切换，请重新打开画布');
        const requestPayload={id:args.id,revision:args.revision,kind:args.kind,title:args.title,body:args.body,stage:args.stage,sourceIds:args.sourceIds,imageIds:args.imageIds};
        const replay=args.requestId?library.workbenchImageReceipt({requestId:args.requestId,requestPayload}):null;
        if(replay||method==='workbenchSaveReceipt')result=replay;
        else{
          const row=args.id?library.get(args.id):null;
          if(args.id&&(!row||row.deleted))throw new Error('记录不存在');
          if(typeof args.body!=='string'||args.body.length>1000000)throw new Error('正文无效或过长');
          library.validateWorkbenchImages({id:args.id,body:args.body,imageIds:args.imageIds??[]});
          const doc=row?updateMarkdownDoc(row.doc,args.body,'personal',row.origin):plainDoc(args.body,'personal');
          const input={id:args.id,revision:args.revision,kind:args.kind,title:args.title,stage:args.stage,sourceIds:args.sourceIds,doc};
          result=args.requestId||args.imageIds?.length?library.saveWorkbenchMarkdown(input,args.imageIds??[],args.requestId,requestPayload):library.save(input);
        }
      }else{
        if(!['relatedArticles','recordNeighborhood','recordRelationAdd','recordRelationRemove','themeWeekRead','themeWeekStart','themeWeekWrite','themeContext','themeList','themeRead','themeSave','themeDelete','themeMemberAdd','themeMemberRemove','recordThemes','readingNoteList','readingNoteSave','snapshot','review','draft','editingDraft','versions','restoreVersion','remove','restoreRemoved','removedRecords','updateRecord','importDate','recordDate','searchRecords','agentState','agentDocumentSave','memorySave','memoryDelete','memoryDecide','originalVersionInfo','annotationList','annotationCreate','annotationUpdate','annotationDelete','annotationRestore','reviewPreview','correctRecordOrigin'].includes(method))throw new Error('未知操作');
        if(['themeSave','themeDelete','themeMemberAdd','themeMemberRemove','recordRelationAdd','recordRelationRemove'].includes(method)&&(!args?.expectedLibraryId||args.expectedLibraryId!==library.themeContext().libraryId))throw new Error('资料库已切换，请重新打开主题');
        result=library[method](args);
      }
      return Response.json({result},{headers:{'Cache-Control':'no-store'}});
    }catch(error){
      if(method==='mobileSync'&&args?.action==='setupCommit'&&process.env.SHIWEN_SYNC_DIAGNOSTICS==='1'){
        // Opt-in synthetic-host diagnostics: stack frames only, never request,
        // response, SQL bindings, credentials, or exception message.
        const frames=String(error?.stack??'').split('\n').slice(1,9).map(frame=>frame.trim());
        const code=typeof error?.code==='string'&&/^SQLITE_[A-Z_]+$/.test(error.code)?error.code:undefined;
        console.error('[shiwen-sync-diagnostic]',JSON.stringify({action:'setupCommit',errorName:String(error?.name??'Error'),...(code?{code}:{}),frames}));
      }
      return Response.json({error:String(error.message??error),...(typeof error.code==='string'?{code:error.code,currentRevision:error.currentRevision}:{}),...(error.name==='ProtocolError'&&error.details&&typeof error.details==='object'?{details:error.details}:{})},{status:400,headers:{'Cache-Control':'no-store'}});
    }
  }}));
}
