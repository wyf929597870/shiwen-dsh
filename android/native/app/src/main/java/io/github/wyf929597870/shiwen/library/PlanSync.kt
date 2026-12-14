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
    private fun bound(state: JSONObject, epoch: String?) = epoch != null &&
        state.optString("libraryId")==repo.libraryId && state.optString("epoch")==epoch &&
        state.optString("deviceId")==repo.deviceId
    private fun state(epoch: String?): JSONObject {
        val saved = docs.read(key)
        if (saved!=null && bound(saved,epoch)) return saved
        return obj("libraryId" to repo.libraryId,"deviceId" to repo.deviceId,"epoch" to epoch,
            "years" to obj(),"pending" to JSONArray(),"supported" to false)
    }
    private fun save(data: JSONObject) {
        docs.write(key,data)
        repo.dao.putMeta(LibraryMeta("plan-changes",UUID.randomUUID().toString()))
        repo.dao.putMeta(LibraryMeta("plan-pending",data.getJSONArray("pending").length().toString()))
    }
    fun archive() = docs.read(key)
    fun restore(data: JSONObject) {
        if (bound(data,repo.registryItem().epoch)) save(data)
        else docs.write("plans:detached",data)
    }
    fun perform(input: JSONObject): JSONObject = repo.db.runInTransaction(Callable {
        val data=state(repo.registryItem().epoch)
        val pending=data.getJSONArray("pending")
        val args=input.getJSONObject("args")
        when (input.getString("method")) {
            "read" -> return@Callable data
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
                    // Later operations for this year depend on this one.
                    data.put("pending",JSONArray(pending.objects().filter { it.getString("year")!=year }))
                }else{
                    val revision=data.getJSONObject("years").getJSONObject(year).getInt("revision")
                    check(revision==args.getInt("revision"))
                    val id=UUID.randomUUID().toString()
                    first.put("operationId",id).put("baseRevision",revision)
                    first.getJSONObject("operation").getJSONObject("args").put("revision",revision).put("requestId",id)
                    pending.objects().firstOrNull { it.optString("dependsOn")==args.getString("operationId") }?.put("dependsOn",id)
                }
                data.remove("conflict")
            }
            else -> error("UNKNOWN_PLAN_METHOD")
        }
        save(data)
        data
    })
    fun sync(epoch: String,supported: Boolean,send:(String,JSONObject)->JSONObject,download:(JSONObject)->JSONObject) {
        fun current()=repo.db.runInTransaction(Callable { state(epoch) })
        fun change(block:(JSONObject)->Unit) = repo.db.runInTransaction {
            check(repo.registryItem().epoch==epoch)
            val data=state(epoch)
            block(data)
            save(data)
        }
        if(!supported){
            if(current().optBoolean("supported"))change { it.put("supported",false) }
            return
        }
        while(true){
            val data=current()
            if(data.has("conflict")) break
            val first=data.getJSONArray("pending").optJSONObject(0)?:break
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
            fun matches(row:JSONObject)=row.getInt("year")==year && row.getInt("revision")==head.getInt("revision") &&
                row.getString("statsVersion")==head.getString("statsVersion")
            val page=cache.optJSONObject(year.toString())?.takeIf(::matches)?:fetch("planPage",request)
            check(matches(page) && page.getJSONArray("months").length()==12)
            years.put(year.toString(),page)
        }
        change { it.put("years",years).put("supported",true).put("timeZone",heads.getString("timeZone")).put("syncedAt",Instant.now().toString()) }
    }
}
