package io.github.wyf929597870.shiwen.library

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Callable

internal class CollectionHighlights(private val repo: LibraryRepository) {
    private val dao = repo.dao
    private val prefix = "collection-highlight:"
    private val pending = "highlight-pending:"
    private fun key(row: JSONObject) = row.getString("recordId") + "/" + row.getString("id")
    private fun read(key: String) = dao.meta(prefix + key)?.let(::JSONObject)
    private fun rows(start: String) = dao.topicKeys(start).map { JSONObject(checkNotNull(dao.meta(it))) }

    companion object {
        fun validate(row: JSONObject) {
            require(UUID.fromString(row.getString("id")).toString() == row.getString("id"))
            require(row.getString("recordId").length in 1..100 && row.getString("version").matches(Regex("[0-9]{13}-[0-9a-f-]{36}")))
            require(row.getLong("start") >= 0 && row.getString("quote").length in 1..8192 && row.getString("quote").isNotBlank())
            require(row.getString("prefix").length <= 64 && row.getString("suffix").length <= 64 && row.getString("note").length <= 8192)
            row.getBoolean("deleted")
        }
    }

    fun archive() = JSONArray(rows(prefix))
    private fun write(row: JSONObject, dirty: Boolean) {
        val id = key(row)
        dao.putMeta(LibraryMeta(prefix + id,row.toString()))
        if (dirty) dao.putMeta(LibraryMeta(pending + id,row.getString("version")))
    }
    fun restore(row: JSONObject) { validate(row); write(row,true) }

    fun perform(method: String, args: JSONObject): Any = repo.db.runInTransaction(Callable {
        val recordId = args.getString("recordId")
        val record = repo.read(recordId)
        require(!record.deleted && record.kind in setOf("web","reference","ai")) { "收藏原文不可用" }
        when (method) {
            "highlightList" -> JSONArray(rows(prefix + recordId + "/").filter { !it.getBoolean("deleted") && it.getString("recordId")==recordId })
            "highlightSave" -> {
                val row = args.getJSONObject("row")
                validate(row)
                require(row.getString("recordId")==recordId)
                val old = read(key(row))
                if (old?.getString("version")!=row.getString("version")) {
                    check(old?.getString("version")==args.stringValue("expectedVersion")) { "划线已变化，请重新打开本篇划线" }
                    write(row,true)
                }
                row
            }
            else -> error("UNKNOWN_HIGHLIGHT_METHOD")
        }
    })

    private fun merge(row: JSONObject) {
        validate(row)
        val local = read(key(row))
        if (local == null || !local.getBoolean("deleted") &&
            (row.getBoolean("deleted") || row.getString("version") > local.getString("version"))) write(row,false)
    }

    fun sync(epoch: String, bootstrap: Boolean, send: (String,JSONObject)->JSONObject, download: (JSONObject)->JSONObject) {
        // A new coordinator must also receive surviving rows that an earlier coordinator acknowledged.
        val cursorKey = "highlight-cursor:" + epoch
        if (bootstrap || dao.meta(cursorKey)==null) repo.db.runInTransaction {
            rows(prefix).forEach { write(it,true) }
            dao.putMeta(LibraryMeta(cursorKey,"0"))
        }
        for (pendingKey in dao.topicKeys(pending)) {
            val id = pendingKey.removePrefix(pending)
            val row = read(id) ?: continue
            val saved = send("highlightMerge",obj("row" to row))
            repo.db.runInTransaction {
                merge(saved)
                if (dao.meta(pendingKey)==row.getString("version")) dao.removeWorkspaceMeta(pendingKey)
            }
        }
        var cursor = dao.meta(cursorKey)?.toLong() ?: 0L
        while (true) {
            val reply = send("highlightChanges",obj("after" to cursor))
            val page = reply.optJSONObject("pageRef")?.let(download) ?: reply
            val next = page.getLong("next")
            check(next >= cursor && (!page.getBoolean("more") || next > cursor))
            repo.db.runInTransaction {
                page.getJSONArray("items").objects().forEach(::merge)
                dao.putMeta(LibraryMeta(cursorKey,next.toString()))
            }
            if (!page.getBoolean("more")) return
            cursor = next
        }
    }
}
