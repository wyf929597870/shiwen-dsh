package io.github.wyf929597870.shiwen.library

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PlanSyncTest {
    @Test fun offlineReplayAndExplicitConflictResolution() {
        val context=ApplicationProvider.getApplicationContext<Context>()
        val library=UUID.randomUUID().toString()
        val epoch=UUID.randomUUID().toString()
        val registryName="plan-test-registry-$library"
        val registry=Room.databaseBuilder(context,LibraryRegistryDatabase::class.java,registryName).build()
        val row=LibraryRegistryRow(library,"Fixture",UUID.randomUUID().toString(),"plan-test-$library",
            "coordinated","complete","fixture",epoch,1,null,null,null,null,null,1,true,false,false,"{}")
        registry.dao().insert(row)
        val repo=LibraryRepository(context,library,row.deviceId,row.name,registry,row)
        try {
            val plan=PlanSync(repo)
            var revision=1
            var loseReply=true
            val received=mutableMapOf<String,Int>()
            fun send(method:String,args:JSONObject):JSONObject {
                val head=obj("year" to 2032,"revision" to revision,"statsVersion" to revision.toString())
                return when(method) {
                    "planHeads" -> obj("timeZone" to "UTC","items" to JSONArray().put(head))
                    "planPage" -> head.put("months",JSONArray((1..12).toList()))
                    "planApply" -> {
                        val a=args.getJSONObject("operation").getJSONObject("args")
                        val id=a.getString("requestId")
                        if(id !in received && a.getInt("revision")!=revision) return obj("status" to "conflict")
                        val accepted=received.getOrPut(id) { ++revision }
                        if(loseReply){ loseReply=false; error("offline") }
                        obj("status" to "updated","revision" to accepted,"requestId" to id,"libraryId" to library)
                    }
                    else -> error(method)
                }
            }
            fun sync()=plan.sync(epoch,true,::send){error("inline")}
            fun action(method:String,args:JSONObject=obj())=plan.perform(obj("method" to method,"args" to args))
            fun queue(id:String)=action("queue",obj("operation" to obj("method" to "progress",
                "args" to obj("year" to 2032,"requestId" to id,"revision" to 1,"expectedLibraryId" to library))))
            sync()
            queue("one"); queue("two")
            assertTrue(runCatching { sync() }.isFailure)
            assertEquals(2,action("read").getJSONArray("pending").length())
            revision++ // concurrent desktop edit
            sync()
            assertTrue(action("read").has("conflict"))
            assertEquals(1,received.size)
            action("retry",obj("operationId" to "two","revision" to revision))
            sync()
            assertEquals(2,received.size)
            assertEquals(0,action("read").getJSONArray("pending").length())
            repo.updateRegistry(row.copy(epoch="new"))
            assertEquals(0,action("read").getJSONObject("years").length())
        } finally {
            repo.executor.shutdownNow()
            repo.db.close()
            registry.close()
            context.deleteDatabase(registryName)
            context.deleteDatabase(row.dbFile)
        }
    }
}
