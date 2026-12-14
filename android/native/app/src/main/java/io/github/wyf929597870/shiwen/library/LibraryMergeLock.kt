package io.github.wyf929597870.shiwen.library

/** SQLite enforces the snapshot boundary for all Room connections, including background jobs. */
internal fun lockMergeSource(repo: LibraryRepository, taskId: String) {
    val existing = repo.dao.meta("merge-write-lock")
    check(existing == null || existing == taskId) { "MERGE_SOURCE_BUSY" }
    repo.dao.putMeta(LibraryMeta("merge-write-lock", taskId))
    val sql = repo.db.openHelper.writableDatabase
    for (table in listOf("records", "versions", "heads", "links", "attachments", "activities",
            "exploration_objects", "branches", "branch_attachments", "provenance", "library_meta")) {
        for (op in listOf("INSERT", "UPDATE", "DELETE")) {
            val row = if (op == "DELETE") "OLD" else "NEW"
            val protectedKey = if (table == "library_meta")
                " AND ($row.key LIKE 'workspace-theme:%' OR $row.key LIKE 'topic-part:workspace-theme:%' OR $row.key LIKE 'plans:%' OR $row.key LIKE 'topic-part:plans:%' OR $row.key LIKE 'collection-highlight:%')" else if (table == "exploration_objects") " AND $row.scope='standalone' AND $row.kind LIKE 'exploration_%'" else ""
            sql.execSQL("CREATE TRIGGER IF NOT EXISTS merge_guard_${table}_$op BEFORE $op ON $table " +
                "WHEN EXISTS (SELECT 1 FROM library_meta WHERE key='merge-write-lock')$protectedKey " +
                "BEGIN SELECT RAISE(ABORT,'资料库合并中或已归档，请在合并后的资料库保存'); END")
        }
    }
}
