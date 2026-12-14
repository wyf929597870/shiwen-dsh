package io.github.wyf929597870.shiwen.widget

import android.app.Activity
import android.os.Bundle
import io.github.wyf929597870.shiwen.R
import android.widget.*
import androidx.core.widget.doAfterTextChanged
import io.github.wyf929597870.shiwen.library.LibraryManager
import io.github.wyf929597870.shiwen.library.LibraryRepository
import org.json.JSONObject
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID
import java.util.concurrent.Executors

class QuickNoteActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val manager by lazy { LibraryManager(applicationContext) }
    private val prefs by lazy { getSharedPreferences("quick-note", MODE_PRIVATE) }
    private lateinit var repo: LibraryRepository
    private lateinit var draft: JSONObject
    private lateinit var status: TextView
    private lateinit var body: EditText
    private lateinit var choices: RadioGroup
    private lateinit var save: Button
    private var loading = true
    private var saving = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.quick_note_editor)
        status = findViewById(R.id.note_status)
        choices = findViewById(R.id.note_choices)
        body = findViewById(R.id.note_body)
        save = findViewById(R.id.note_save)
        save.setOnClickListener { submit() }
        worker.execute {
            runCatching {
                draft = prefs.getString("draft", null)?.let(::JSONObject) ?: JSONObject()
                repo = draft.optString("library").takeIf { it.isNotEmpty() }?.let(manager::openLibrary) ?: manager.active()
                val pending = draft.optString("requestId")
                if (pending.isNotEmpty() && repo.dao.receipt(pending) != null) {
                    check(prefs.edit().remove("draft").commit())
                    draft = JSONObject()
                    repo = manager.active()
                }
                val destination = repo.dao.meta("merged-into-library")
                if (destination != null) {
                    repo = manager.openLibrary(destination)
                    draft.remove("requestId")
                }
                draft.put("library", repo.libraryId)
                val name = repo.registryItem().name
                runOnUiThread {
                    if (isDestroyed || isFinishing) return@runOnUiThread
                    status.text = "保存到「$name」"
                    val selected = choices.findViewWithTag<RadioButton>(draft.optString("kind", "idea"))
                    choices.check(selected.id)
                    body.setText(draft.optString("body"))
                    body.setSelection(body.length())
                    body.doAfterTextChanged { edited() }
                    choices.setOnCheckedChangeListener { _, _ -> edited() }
                    loading = false
                    body.isEnabled = true
                    save.isEnabled = body.text.isNotBlank()
                    body.requestFocus()
                    body.post { (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager)
                        .showSoftInput(body, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT) }
                }
            }.onFailure { runOnUiThread { status.text = "无法打开资料库：${it.message}" } }
        }
    }

    private fun edited() {
        if (loading || saving) return
        save.isEnabled = body.text.isNotBlank()
        draft.put("body", body.text.toString()).put("kind", choices.findViewById<RadioButton>(choices.checkedRadioButtonId).tag)
        draft.remove("requestId")
        draft.remove("time")
        prefs.edit().putString("draft", draft.toString()).apply()
    }

    private fun submit() {
        if (saving || body.text.isBlank()) return
        saving = true
        body.isEnabled = false
        for (i in 0 until choices.childCount) choices.getChildAt(i).isEnabled = false
        save.isEnabled = false
        if (!draft.has("requestId")) draft.put("requestId", UUID.randomUUID().toString())
        if (!draft.has("time")) draft.put("time", ZonedDateTime.now().toString())
        val frozen = JSONObject(draft.toString())
        worker.execute {
            val result = runCatching {
                check(prefs.edit().putString("draft", frozen.toString()).commit())
                val target = repo.dao.meta("merged-into-library")
                if (target != null) {
                    repo = manager.openLibrary(target)
                    draft.put("library", target)
                    check(prefs.edit().putString("draft", draft.toString()).commit())
                    error("资料库已合并，将保存到「${repo.registryItem().name}」，请再次点保存")
                }
                check(repo.dao.meta("merge-write-lock") == null) { "已存草稿，资料库合并后可保存" }
                saveQuickNote(repo, frozen)
                check(prefs.edit().remove("draft").commit())
            }
            runOnUiThread {
                if (result.isSuccess) finish()
                else {
                    saving = false
                    body.isEnabled = true
                    for (i in 0 until choices.childCount) choices.getChildAt(i).isEnabled = true
                    save.isEnabled = body.text.isNotBlank()
                    status.text = "草稿已保留 · ${result.exceptionOrNull()?.message}"
                }
            }
        }
    }

    override fun onDestroy() {
        worker.execute { manager.close() }
        worker.shutdown()
        super.onDestroy()
    }
}

/** Keep the same request, text and local date when replaying an interrupted save. */
internal fun saveQuickNote(repo: LibraryRepository, draft: JSONObject) {
    val at = ZonedDateTime.parse(draft.getString("time"))
    val kind = draft.optString("kind", "idea")
    require(kind in setOf("idea", "freewrite", "journal"))
    val text = draft.getString("body")
    require(text.isNotBlank())
    val request = draft.getString("requestId")
    val markdown = if (kind == "journal") at.format(DateTimeFormatter.ofPattern("HH:mm", java.util.Locale.ROOT)) + " " + text else text
    repo.create(request, JSONObject().put("id", request).put("kind", kind).put("origin", "personal")
        .put("markdown", markdown).put("contentDay", at.toLocalDate().toString()), 1)
}
