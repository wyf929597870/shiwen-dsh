package io.github.wyf929597870.shiwen.library

import org.junit.Assert.*
import org.junit.Test

class SyncPageWindowTest {
    @Test fun oversizedPageKeepsCursorUntilSuccess() {
        for (action in listOf("CHANGES", "BOOTSTRAPPAGE")) {
            val window = SyncPageWindow()
            val calls = mutableListOf<Int>()
            val results = mutableListOf<Int>()
            while (results.size < 29) {
                results += window.read { limit ->
                    calls.add(limit)
                    if (limit > 12) error("SYNC_${action}_NODE_RESPONSE_TOO_LARGE")
                    (results.size until minOf(29, results.size + limit)).toList()
                }
            }
            assertEquals(listOf(100,50,25,12,12,12), calls)
            assertEquals((0..28).toList(), results)
        }
    }

    @Test fun singleOversizedItemAndUnrelatedFailuresStop() {
        for ((code, expected) in listOf("SYNC_CHANGES_NODE_RESPONSE_TOO_LARGE" to 7, "NODE_CHANGED" to 1)) {
            var count = 0
            val result = runCatching { SyncPageWindow().read<Unit> { count++; error(code) } }
            assertEquals(code, result.exceptionOrNull()?.message)
            assertEquals(expected, count)
        }
    }
}
