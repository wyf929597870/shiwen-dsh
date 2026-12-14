package io.github.wyf929597870.shiwen.library

/** Retry only read-only page requests, retaining their cursor until a complete page arrives. */
internal class SyncPageWindow {
    private var limit = 100
    fun <T> read(fetch: (Int) -> T): T {
        while (true) {
            try {
                return fetch(limit)
            } catch (failure: IllegalStateException) {
                if (limit == 1 || failure.message !in setOf(
                        "SYNC_CHANGES_NODE_RESPONSE_TOO_LARGE",
                        "SYNC_BOOTSTRAPPAGE_NODE_RESPONSE_TOO_LARGE"
                    )) throw failure
                limit /= 2
            }
        }
    }
}
