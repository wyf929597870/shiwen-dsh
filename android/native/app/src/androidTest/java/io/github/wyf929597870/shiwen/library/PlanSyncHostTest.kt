package io.github.wyf929597870.shiwen.library

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.wyf929597870.shiwen.network.NodeConnection
import io.github.wyf929597870.shiwen.network.NodeSettingsStore
import java.util.UUID
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Each phase starts in a fresh test-app process. The host runner physically removes the USB port mapping for offline edits. */
@RunWith(AndroidJUnit4::class)
class PlanSyncHostTest {
    @get:Rule val foreground = ForegroundIntegrationRule()

    @Test fun plansConverge() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.containsKey("planPhase"))
        fun arg(key:String) = requireNotNull(args.getString(key))
        val phase = arg("planPhase")
        val library = UUID.fromString(arg("library")).toString()
        val host = java.net.URI(arg("host"))
        require(host.scheme=="http" && host.host=="127.0.0.1" && host.port>0)
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = LibraryManager(context,"plan-host-test-registry-$library","plan-host-test-legacy-$library")
        val nodes = NodeSettingsStore(context,"plan-host-test-nodes-$library")
        val coordinator = LibrarySyncCoordinator(context,manager,nodes)
        fun waitFor(op:JSONObject,expected:String="completed") {
            val end = System.nanoTime()+30_000_000_000L
            var progress = JSONObject()
            while (System.nanoTime()<end) {
                progress = coordinator.progress(library,op.getString("operationId"))
                if (progress.optString("state") in setOf("completed","failed")) {
                    assertEquals(progress.toString(),expected,progress.getString("state"))
                    return
                }
                Thread.sleep(50)
            }
            fail("Sync timed out: $progress")
        }
        val watchdog=java.util.Timer(true)
        watchdog.schedule(object:java.util.TimerTask(){
            override fun run(){
                val trace=Thread.getAllStackTraces().filterValues { frames ->
                    frames.any { it.className.contains("shiwen.library.") }
                }.values.joinToString("\n"){ frames -> frames.take(30).joinToString("\n") }
                InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
                    putString("stream","\nSync diagnostic $phase\n$trace\n")
                })
            }
        },8000L)
        try {
            if (phase=="cleanup") return
            if (phase=="initial") {
                val node = nodes.save(null,"Isolated plan test",host.toString(),true).getString("id")
                NodeConnection(nodes).refresh(node,arg("password"))
                val started = coordinator.connect(node)
                assertEquals(library,started.getString("libraryId"))
                waitFor(started)
            }
            val repo = manager.openLibrary(library)
            val plans=PlanSync(repo)
            fun call(method:String,params:JSONObject=obj())=plans.perform(obj("method" to method,"args" to params))
            fun snapshot()=call("read").getJSONObject("years").getJSONObject("2032")
            fun item()=snapshot().getJSONArray("months").getJSONObject(0).getJSONArray("items").getJSONObject(0)
            fun sync()=waitFor(coordinator.syncNow(library,"manual"))
            when(phase){
                "initial" -> {
                    assertEquals("Example",item().getJSONObject("book").getString("title"))
                    assertEquals(1,snapshot().getInt("revision"))
                    assertEquals(arg("stats"),snapshot().getString("statsVersion"))
                }
                "offline" -> {
                    assertTrue(runCatching { java.net.Socket().use { it.connect(java.net.InetSocketAddress(host.host,host.port),2000) } }.isFailure)
                    val fields=obj("year" to 2032,"revision" to 1,"requestId" to "offline-confirm","reason" to "read",
                        "expectedLibraryId" to library,"action" to obj("op" to "confirm","goalKey" to "books",
                        "month" to "2032-02","itemKey" to "example","label" to "Example","evidenceKey" to "example-book"))
                    call("queue",obj("operation" to obj("method" to "progress","args" to fields)))
                    assertEquals(1,coordinator.status(library).getInt("pendingCount"))
                    assertEquals(0,item().getInt("actual"))
                }
                "conflict" -> {
                    sync()
                    assertEquals("revision_conflict",call("read").getJSONObject("conflict").getString("code"))
                    assertEquals(2,snapshot().getInt("revision"))
                    assertEquals("Parallel edit",snapshot().getString("theme"))
                    assertEquals(1,call("read").getJSONArray("pending").length())
                }
                "retry" -> {
                    assertEquals(2,snapshot().getInt("revision"))
                    call("retry",obj("operationId" to "offline-confirm","revision" to 2))
                    sync()
                    assertEquals(0,call("read").getJSONArray("pending").length())
                    assertEquals("2032-02",item().getString("completedMonth"))
                    assertEquals(1,snapshot().getJSONArray("months").getJSONObject(1).getJSONObject("actual").getInt("books"))
                    assertEquals(3,snapshot().getInt("revision"))
                }
                "phoneCreate" -> {
                    assertTrue(call("read").getBoolean("canCreate"))
                    val v=exercisePhonePlan(repo,"create")
                    assertEquals("On phone",v.getString("focus"))
                    assertEquals(4,call("read").getJSONArray("pending").length())
                }
                "pushPhone" -> {
                    sync()
                    assertEquals(0,call("read").getJSONArray("pending").length())
                    assertEquals("Phone edited",exercisePhonePlan(repo,"read").getString("theme"))
                }
                "pullDesktop" -> {
                    sync()
                    val v=exercisePhonePlan(repo,"read")
                    assertEquals("Desktop reply",v.getString("theme"))
                    assertEquals("Desktop month",v.getString("focus"))
                    exercisePhonePlan(repo,"edit")
                    sync()
                    assertEquals(0,call("read").getJSONArray("pending").length())
                }
                "compare" -> {
                    sync()
                    assertEquals(arg("stats"),snapshot().getString("statsVersion"))
                    assertEquals(1,snapshot().getJSONArray("goals").getJSONObject(0).getInt("actual"))
                }
                else -> error("Unknown phase")
            }
        } finally {
            watchdog.cancel()
            coordinator.close()
            if (phase=="cleanup") { manager.closeForTest(); nodes.clearForTest() } else manager.close()
        }
    }
}
