package io.github.wyf929597870.shiwen.library

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Callable

/** A complete download replaces the previous snapshot in one Room transaction.
 * Never hold the transaction across a network request. */
internal class PlanSync(private val repo: LibraryRepository) {
    private val docs = TopicDocuments(repo.dao)
    private val key = "plans:v1"
    private val standalone get() = repo.registryItem().role == "standalone"
    private fun bound(state: JSONObject, epoch: String?) =
        state.optString("libraryId")==repo.libraryId && state.optString("deviceId")==repo.deviceId &&
        (if (standalone) state.optBoolean("standalone") else epoch!=null && state.optString("epoch")==epoch)
    private fun empty(epoch:String?) = obj("libraryId" to repo.libraryId,"deviceId" to repo.deviceId,"epoch" to epoch,
        "standalone" to standalone,"timeZone" to java.time.ZoneId.systemDefault().id,
        "years" to obj(),"pending" to JSONArray(),"supported" to standalone,"version" to "")
    private fun state(epoch: String?): JSONObject {
        val saved = docs.read(key)
        if (saved!=null && bound(saved,epoch)) return saved
        return empty(epoch)
    }
    private fun save(data: JSONObject) {
        data.put("version",UUID.randomUUID().toString())
        docs.write(key,data)
        repo.dao.putMeta(LibraryMeta("plan-changes",data.getString("version")))
        repo.dao.putMeta(LibraryMeta("plan-pending",data.getJSONArray("pending").length().toString()))
    }
    fun archive() = docs.read(key)
    fun restore(data: JSONObject) {
        if (standalone) {
            // Restoring into an independent library copies content, never a foreign queue or binding.
            val copy=empty(repo.registryItem().epoch)
            copy.put("years",data.getJSONObject("years")).put("timeZone",data.optString("timeZone",copy.getString("timeZone")))
            save(copy)
        } else if (bound(data,repo.registryItem().epoch)) save(data)
        else docs.write("plans:detached",data)
    }

    // Promote a phone-first snapshot only during a same-library bootstrap or an explicit library merge.
    fun importLocal(local: JSONObject, marker:String) = repo.db.runInTransaction {
        check(!standalone && local.optBoolean("standalone"))
        val epoch=checkNotNull(repo.registryItem().epoch)
        val data=state(epoch)
        if(data.optJSONObject("imports")?.has(marker)==true) return@runInTransaction
        val pending=data.getJSONArray("pending")
        val target=data.getJSONObject("years")
        val years=local.getJSONObject("years")
        for (year in years.keys()) {
            val value=years.getJSONObject(year)
            val plan=JSONObject(value.getJSONObject("plan").toString()).apply { remove("seedKey") }
            require(plan.getInt("year").toString()==year)
            val actions=JSONArray()
            val facts=value.optJSONArray("facts")?.objects() ?: value.optJSONObject("evidence")?.let { evidence ->
                evidence.keys().asSequence().flatMap { evidence.getJSONArray(it).objects().asSequence() }
                    .filter { it.has("op") }.distinctBy { it.getString("id") }.toList()
            }.orEmpty()
            for(fact in facts.filter { it.optBoolean("active") }.sortedBy { if(it.optString("op")=="start") 0 else 1 }) {
                val action=JSONObject(fact.toString())
                listOf("id","identity","active","reason","at","sourceStatus","amount").forEach { action.remove(it) }
                if(action.optString("op")=="exclude")action.remove("month")
                actions.put(action)
            }
            val id=UUID.randomUUID().toString()
            val args=obj("plan" to plan,"requestId" to id,"expectedLibraryId" to repo.libraryId,
                "actions" to actions,"sourceLibraryId" to local.getString("libraryId"))
            pending.put(obj("year" to year,"operationId" to id,"baseRevision" to 0,
                "operation" to obj("method" to "create","args" to args)))
            if(!target.has(year))target.put(year,value.put("local",true))
        }
        data.put("imports",(data.optJSONObject("imports")?:obj()).put(marker,true))
        save(data)
    }

    private fun records(year:Int):JSONObject {
        require(year in 1900..9999)
        val rows=JSONArray()
        val records=repo.dao.planRecords(year.toString(),"${year-1}-12-31",if(year==9999)"9999-12-31" else "${year+1}-01-01")
        for (r in records) {
            val personal=r.origin=="personal" && JSONArray(r.sourcesJson).objects().any {
                it.optString("origin")=="personal" && WritingDelta.count(it.optString("text"))>0
            }
            val row=obj("id" to r.id,"title" to r.title,"kind" to r.kind,"origin" to r.origin,
                "revision" to (if(r.syncState=="synced") r.serverRevision ?: r.revision else r.revision),"created" to r.createdAt,"personal" to personal,
                "dated" to (r.contentDay!=null),"contentDay" to r.contentDay)
            if(r.kind=="journal" && personal && (r.markdown.contains("运动") || r.markdown.contains("锻炼")))
                row.put("journal",r.markdown)
            rows.put(row)
        }
        return obj("records" to rows)
    }
    fun perform(input: JSONObject): JSONObject = repo.db.runInTransaction(Callable {
        val data=state(repo.registryItem().epoch)
        val pending=data.getJSONArray("pending")
        val args=input.getJSONObject("args")
        when (input.getString("method")) {
            "read" -> return@Callable data.put("version",data.optString("version","")).put("localRecords",true)
            "records" -> return@Callable records(args.getInt("year"))
            "commit" -> {
                check(data.optBoolean("supported") && !data.has("conflict")) { "PLAN_SYNC_UNAVAILABLE" }
                val op=args.getJSONObject("operation")
                val method=op.getString("method")
                require(method in setOf("create","progress","update"))
                val fields=op.getJSONObject("args")
                val snapshot=args.getJSONObject("snapshot")
                val year=snapshot.getInt("year").toString()
                val id=fields.getString("requestId")
                require(fields.getString("expectedLibraryId")==repo.libraryId && id.length in 1..100)
                val years=data.getJSONObject("years")
                val old=years.optJSONObject(year)
                if(old?.optString("lastRequest")==id) return@Callable obj("status" to "replayed")
                check(args.getString("version")==data.optString("version","")) { "PLAN_CHANGED" }
                val base=old?.getInt("revision")?:0
                require(snapshot.getInt("revision")==base+1 && snapshot.getJSONObject("plan").getInt("year").toString()==year)
                if(method=="create") {
                    check(old==null && (standalone || data.optBoolean("canCreate")))
                    require(fields.getJSONObject("plan").getInt("year").toString()==year && !fields.getJSONObject("plan").has("seedKey"))
                } else check(base>0 && fields.getInt("revision")==base && fields.getInt("year").toString()==year)
                if(!standalone){
                    val last=pending.objects().lastOrNull { it.getString("year")==year }
                    pending.put(obj("year" to year,"operationId" to id,"baseRevision" to base,
                        "dependsOn" to last?.getString("operationId"),"operation" to op))
                }
                years.put(year,snapshot.put("lastRequest",id))
                save(data)
                return@Callable obj("status" to "saved")
            }
            "queue" -> {
                check(data.optBoolean("supported") && !data.has("conflict")) { "PLAN_SYNC_UNAVAILABLE" }
                val op=args.getJSONObject("operation")
                require(op.getString("method") in setOf("progress","update"))
                val fields=op.getJSONObject("args")
                val year=fields.getInt("year").toString()
                val id=fields.getString("requestId")
                require(fields.getString("expectedLibraryId")==repo.libraryId && id.length in 1..100)
                val previous=pending.objects().find { it.getString("operationId")==id }
                if (previous!=null) {
                    check(previous.getJSONObject("operation").toString()==op.toString())
                    return@Callable data
                }
                val base=fields.getInt("revision")
                check(data.getJSONObject("years").getJSONObject(year).getInt("revision")==base) { "PLAN_CHANGED" }
                val last=pending.objects().lastOrNull { it.getString("year")==year }
                pending.put(obj("year" to year,"operationId" to id,"baseRevision" to base,
                    "dependsOn" to last?.getString("operationId"),"operation" to op))
            }
            "discard","retry" -> {
                val first=pending.getJSONObject(0)
                check(data.has("conflict") && first.getString("operationId")==args.getString("operationId"))
                val year=first.getString("year")
                if(input.getString("method")=="discard"){
                    val remote=data.optJSONObject("remoteConflict")
                    if(remote!=null)data.getJSONObject("years").put(year,remote)
                    else if(first.getJSONObject("operation").getString("method")=="create")data.getJSONObject("years").remove(year)
                    // Later operations for this year depend on this one.
                    data.put("pending",JSONArray(pending.objects().filter { it.getString("year")!=year }))
                }else{
                    check(first.getJSONObject("operation").getString("method")!="create")
                    val revision=(data.optJSONObject("remoteConflict")?:data.getJSONObject("years").getJSONObject(year)).getInt("revision")
                    check(revision==args.getInt("revision"))
                    val id=UUID.randomUUID().toString()
                    first.put("operationId",id).put("baseRevision",revision)
                    first.getJSONObject("operation").getJSONObject("args").put("revision",revision).put("requestId",id)
                    pending.objects().firstOrNull { it.optString("dependsOn")==args.getString("operationId") }?.put("dependsOn",id)
                }
                data.remove("conflict")
                data.remove("remoteConflict")
            }
            else -> error("UNKNOWN_PLAN_METHOD")
        }
        save(data)
        data
    })
    var allowCreate = false
    fun sync(epoch: String,supported: Boolean,send:(String,JSONObject)->JSONObject,download:(JSONObject)->JSONObject) {
        val local=repo.db.runInTransaction(Callable { archive() })
        if (local?.optBoolean("standalone")==true && local.optString("libraryId")==repo.libraryId &&
            local.optString("deviceId")==repo.deviceId) importLocal(local,"bootstrap")
        fun current()=repo.db.runInTransaction(Callable { state(epoch) })
        fun change(block:(JSONObject)->Unit) = repo.db.runInTransaction {
            check(repo.registryItem().epoch==epoch)
            val data=state(epoch)
            block(data)
            save(data)
        }
        if(!supported){
            if(!current().optBoolean("unsupportedNode")) change { it.put("supported",false).put("unsupportedNode",true) }
            return
        }
        if (current().optBoolean("unsupportedNode")) change { it.remove("unsupportedNode") }
        while(true){
            val data=current()
            if(data.has("conflict")) break
            val first=data.getJSONArray("pending").optJSONObject(0)?:break
            if(first.getJSONObject("operation").getString("method")=="create" && !allowCreate) break
            val result=send("planApply",obj("operation" to first.getJSONObject("operation")))
            change { latest ->
                val pending=latest.getJSONArray("pending")
                val id=first.getString("operationId")
                check(pending.getJSONObject(0).getString("operationId")==id)
                if(result.optString("status")=="conflict")latest.put("conflict",result)
                else {
                    check(result.getString("requestId")==id && result.getString("libraryId")==repo.libraryId)
                    pending.remove(0)
                    pending.objects().firstOrNull { it.optString("dependsOn")==id }?.let {
                        it.remove("dependsOn")
                        it.getJSONObject("operation").getJSONObject("args").put("revision",result.getInt("revision"))
                    }
                }
            }
        }
        fun fetch(action:String,args:JSONObject):JSONObject {
            val reply=send(action,args)
            return reply.optJSONObject("pageRef")?.let(download)?:reply
        }
        val heads=fetch("planHeads",obj())
        val cache=current().getJSONObject("years")
        val years=obj()
        for(head in heads.getJSONArray("items").objects()){
            val year=head.getInt("year")
            val request=obj("year" to year,"revision" to head.getInt("revision"),"statsVersion" to head.getString("statsVersion"))
            fun matches(row:JSONObject)=!row.optBoolean("local") && row.getInt("year")==year && row.getInt("revision")==head.getInt("revision") &&
                row.getString("statsVersion")==head.getString("statsVersion")
            val page=cache.optJSONObject(year.toString())?.takeIf(::matches)?:fetch("planPage",request)
            check(matches(page) && page.getJSONArray("months").length()==12)
            years.put(year.toString(),page)
        }
        change { latest ->
            val pending=latest.getJSONArray("pending").objects()
            if(latest.has("conflict"))pending.firstOrNull()?.let { first ->
                latest.put("remoteConflict",years.optJSONObject(first.getString("year")))
            }
            // A write can be queued while the network is fetching a page. Keep that draft visible.
            for(op in pending){
                val year=op.getString("year")
                val draft=latest.getJSONObject("years").optJSONObject(year)
                if(draft?.optBoolean("local")==true)years.put(year,draft)
            }
            latest.put("localRecords",true).put("canCreate",allowCreate).put("years",years).put("supported",true).put("timeZone",heads.getString("timeZone")).put("syncedAt",Instant.now().toString()) }
    }
}
