package io.github.wyf929597870.shiwen.library

import android.content.Context
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

// No network or user navigation. The WebView executes only our bundled test fixture.
internal fun exercisePhonePlan(repo:LibraryRepository, phase:String):JSONObject {
    val test=InstrumentationRegistry.getInstrumentation()
    val source=test.context.assets.open("plan-device.js").bufferedReader().use { it.readText() }
    val done=CountDownLatch(1)
    var result=""
    val bridge=object {
        @JavascriptInterface fun invoke(input:String):String = try {
            PlanSync(repo).perform(JSONObject(input)).toString()
        } catch(e:Exception) { obj("failure" to e.toString()).toString() }
        @JavascriptInterface fun finish(value:String) { result=value; done.countDown() }
    }
    lateinit var web: WebView
    test.runOnMainSync {
        web=WebView(test.targetContext)
        web.settings.javaScriptEnabled=true
        web.settings.blockNetworkLoads=true
        web.settings.allowFileAccess=false
        web.settings.allowContentAccess=false
        web.addJavascriptInterface(bridge,"PlanFixture")
        web.webViewClient=object:android.webkit.WebViewClient(){
            override fun onPageFinished(view:WebView,url:String) {
                web.evaluateJavascript(source+";window.exercisePlans("+JSONObject.quote(repo.libraryId)+","+JSONObject.quote(phase)+").then(r=>PlanFixture.finish(JSON.stringify(r)),e=>PlanFixture.finish(JSON.stringify({error:String(e)})))",null)
            }
        }
        web.loadData("<!doctype html><title>Fixture</title>","text/html","utf-8")
    }
    try {
        assertTrue("WebView plan timeout",done.await(24,TimeUnit.SECONDS))
        val value=JSONObject(result)
        assertFalse(result,value.has("error"))
        return value
    } finally { test.runOnMainSync { web.destroy() } }
}

@RunWith(AndroidJUnit4::class)
class StandalonePlanTest {
    @get:Rule val foreground=ForegroundIntegrationRule()
    @Test fun standaloneYearMonthStatsAndBackup(){
        val context=ApplicationProvider.getApplicationContext<Context>()
        val ns="local-plan-test-"+UUID.randomUUID()
        val manager=LibraryManager(context,ns,"$ns-legacy")
        try {
            val repo=manager.create("Isolated phone")
            fun record(kind:String, body:String) {
                repo.create(UUID.randomUUID().toString(),obj("kind" to kind,"title" to kind,
                    "markdown" to body,"origin" to "personal","processing" to "original","contentDay" to "2034-02-14"),1)
            }
            record("freewrite","测试自由书写")
            record("journal","| 项目 | 状态 |\n| --- | --- |\n| 运动 | ✓ |")
            val value=exercisePhonePlan(repo,"create")
            assertEquals("Phone edited",value.getString("theme"))
            assertEquals("On phone",value.getString("focus"))
            assertEquals(1,value.getInt("count"))
            assertEquals(2,value.getJSONObject("actual").getInt("freewrite"))
            assertEquals(1,value.getJSONObject("actual").getInt("exercise"))
            val codec=LibraryImportExport(LibraryFileTransfer(context))
            val file=codec.createBackup(repo,false)
            try {
                val target=codec.restoreBackup(manager,file,"Restored",asNewLibrary=true,requestId=UUID.randomUUID().toString())
                val copy=manager.openLibrary(target.libraryId)
                LibraryClientArchive(context).restoreDrafts(copy)
                assertNotEquals(repo.libraryId,copy.libraryId)
                assertEquals(value.toString(),exercisePhonePlan(copy,"read").toString())
                assertEquals("Second phone edit",exercisePhonePlan(copy,"edit").getString("focus"))
                assertEquals("On phone",exercisePhonePlan(repo,"read").getString("focus"))
            } finally { file.delete() }
        } finally { manager.closeForTest() }
    }
}
