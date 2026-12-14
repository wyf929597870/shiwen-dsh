package io.github.wyf929597870.shiwen.library

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.github.wyf929597870.shiwen.widget.saveQuickNote
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class QuickNoteMergeTest {
    @Test fun offlineWidgetSharesTheJournalAndHonorsTheSourceLock() {
        val app = ApplicationProvider.getApplicationContext<Context>()
        val suffix = UUID.randomUUID().toString()
        val manager = LibraryManager(app, "widget-test-$suffix", "widget-legacy-$suffix")
        try {
            val repo = manager.create("隔离测试")
            fun draft(kind:String, text:String, time:String) = JSONObject().put("kind",kind).put("body",text)
                .put("requestId",UUID.randomUUID().toString()).put("time","2026-11-30T$time:00+08:00")
            saveQuickNote(repo,draft("idea","想法","09:00"))
            saveQuickNote(repo,draft("freewrite","自由书写","09:01"))
            saveQuickNote(repo,draft("journal","早","09:02"))
            val late=draft("journal","晚","23:59")
            saveQuickNote(repo,late)
            saveQuickNote(repo,late)
            assertEquals(3,repo.dao.allRecords().size)
            assertEquals("09:02 早\n\n23:59 晚",repo.dao.journalForDay("2026-11-30")?.markdown)
            val pending=draft("idea","合并期间的草稿","10:00")
            repo.db.runInTransaction { lockMergeSource(repo,suffix) }
            assertTrue(runCatching { saveQuickNote(repo,pending) }.isFailure)
            assertEquals(3,repo.dao.allRecords().size)
            repo.dao.removeWorkspaceMeta("merge-write-lock")
            saveQuickNote(repo,pending)
            assertEquals(4,repo.dao.allRecords().size)
        } finally { manager.closeForTest() }
    }
}
