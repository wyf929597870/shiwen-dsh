package io.github.wyf929597870.shiwen.probe

import org.json.JSONObject

import android.net.Uri
import androidx.activity.result.ActivityResult
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicBoolean
import io.github.wyf929597870.shiwen.agent.PhoneAgent
import io.github.wyf929597870.shiwen.agent.AgentRecordActions
import io.github.wyf929597870.shiwen.agent.LocalAgentProfileStore
import io.github.wyf929597870.shiwen.agent.ModelConfigDialog
import io.github.wyf929597870.shiwen.network.NodeSettingsStore
import io.github.wyf929597870.shiwen.network.NodeConnection
import io.github.wyf929597870.shiwen.network.NodeAgentActions
import io.github.wyf929597870.shiwen.network.NodeSettingsDialog
import io.github.wyf929597870.shiwen.network.NodeManagementActions
import io.github.wyf929597870.shiwen.network.ExternalClientTokenDialog
import io.github.wyf929597870.shiwen.library.LibraryManager
import io.github.wyf929597870.shiwen.library.LibraryRepository
import io.github.wyf929597870.shiwen.library.LibraryRecord
import io.github.wyf929597870.shiwen.library.RecordEditorDraftStore
import io.github.wyf929597870.shiwen.library.LibrarySyncCoordinator
import io.github.wyf929597870.shiwen.library.LibrarySyncScheduler
import io.github.wyf929597870.shiwen.library.LibrarySyncWorkPolicy

@CapacitorPlugin(name = "LibraryProbe")
class LibraryProbePlugin : Plugin() {
    @PluginMethod fun storageInfo(call: PluginCall) = run(call) {
        JSObject(io.github.wyf929597870.shiwen.library.LibraryStorageInfo(context).read(repository).toString())
    }
    @PluginMethod fun storageClearTemporary(call: PluginCall) = run(call) {
        JSObject(io.github.wyf929597870.shiwen.library.LibraryStorageInfo(context).clearExpired().toString())
    }
    @PluginMethod fun libraryRename(call: PluginCall) = run(call) {
        val name = call.getString("name")?.trim() ?: error("LIBRARY_NAME_REQUIRED")
        require(name.length in 1..80) { "INVALID_LIBRARY_NAME" }
        libraryManager.update(libraryManager.row(repository.libraryId).copy(name = name))
        JSObject().put("libraryId", repository.libraryId).put("name", name)
    }
    private val shareInbox by lazy { io.github.wyf929597870.shiwen.library.ShareInboxStore(context) }
    @PluginMethod fun shareInboxList(call: PluginCall) = run(call) { JSObject(shareInbox.list().toString()) }
    @PluginMethod fun shareInboxDismiss(call: PluginCall) = run(call) {
        JSObject(shareInbox.dismiss(call.getString("id") ?: error("SHARE_ID_REQUIRED")).toString())
    }
    @PluginMethod fun shareInboxSave(call: PluginCall) = run(call) {
        val target = libraryManager.openLibrary(call.getString("targetLibraryId") ?: error("TARGET_LIBRARY_REQUIRED"))
        val row = shareInbox.save(call.getString("id") ?: error("SHARE_ID_REQUIRED"), target,
            call.getObject("record") ?: error("RECORD_REQUIRED"))
        JSObject().put("record", json(row, true)).put("libraryId", target.libraryId).put("syncState", row.syncState)
            .put("receipt", JSObject().put("status", "applied").put("recordId", row.id))
    }
    private val fileTransferDelegate = lazy {
        io.github.wyf929597870.shiwen.library.LibraryTransferController(activity, libraryManager, libraryExecutor) { call, intent ->
            startActivityForResult(call, intent, "fileTransferResult")
        }
    }
    private val fileTransfers by fileTransferDelegate
    override fun handleOnDestroy() {
        if (nodeMonitorDelegate.isInitialized()) nodeMonitor.close()
        if (fileTransferDelegate.isInitialized()) fileTransfers.destroy()
        if (recoveryCoordinatorDelegate.isInitialized()) recoveryCoordinator.close()
        super.handleOnDestroy()
    }
    private fun beginTransfer(call: PluginCall, kind: String) = trusted({
        val admitted = generation.get()
        libraryExecutor.execute {
            try {
                val bound = currentRepository ?: libraryManager.active().also { currentRepository = it }
                check(call.getString("libraryId") == bound.libraryId && call.getLong("pageGeneration") == admitted &&
                    generation.get() == admitted) { "STALE_CONTEXT" }
                fileTransfers.start(call, bound, kind) { generation.get() == admitted && currentRepository === bound }
            } catch (error: Exception) { call.reject(error.message ?: "FILE_TRANSFER_FAILED") }
        }
    }, call)
    @PluginMethod fun markdownImport(call: PluginCall) = beginTransfer(call, "markdownImport")
    @PluginMethod fun attachmentPick(call: PluginCall) = beginTransfer(call, "attachmentPick")
    @PluginMethod fun attachmentStageDelete(call: PluginCall) = run(call) {
        val ids = call.getArray("ids") ?: org.json.JSONArray()
        val store = io.github.wyf929597870.shiwen.library.LibraryAttachmentDraftStore(context, repository.libraryId)
        for (index in 0 until ids.length()) store.delete(ids.getString(index))
        JSObject().put("deleted", ids.length())
    }
    @PluginMethod fun recordExport(call: PluginCall) = beginTransfer(call, "recordExport")
    @PluginMethod fun recordExportWithImages(call: PluginCall) = beginTransfer(call, "recordExportWithImages")
    @PluginMethod fun libraryBackupExport(call: PluginCall) = beginTransfer(call, "libraryBackupExport")
    @PluginMethod fun libraryBackupRestore(call: PluginCall) = beginTransfer(call, "libraryBackupRestore")
    @ActivityCallback private fun fileTransferResult(call: PluginCall?, result: ActivityResult) = fileTransfers.onResult(call, result)
    @PluginMethod fun recordCopy(call: PluginCall) = run(call) {
        val target = libraryManager.openLibrary(call.getString("targetLibraryId") ?: error("TARGET_LIBRARY_REQUIRED"))
        val row = io.github.wyf929597870.shiwen.library.LibraryImportExport(
            io.github.wyf929597870.shiwen.library.LibraryFileTransfer(context)).copyRecordText(repository, target,
            call.getString("id") ?: error("RECORD_ID_REQUIRED"), call.getString("requestId") ?: error("MISSING_REQUEST"))
        JSObject().put("record", json(row, true)).put("syncState", row.syncState)
            .put("receipt", JSObject().put("status", "applied").put("recordId", row.id))
    }
    @PluginMethod fun recordCopyWithImages(call: PluginCall) = run(call) {
        val target = libraryManager.openLibrary(call.getString("targetLibraryId") ?: error("TARGET_LIBRARY_REQUIRED"))
        val row = io.github.wyf929597870.shiwen.library.LibraryImageCopy.copy(repository, target,
            call.getString("id") ?: error("RECORD_ID_REQUIRED"), call.getString("requestId") ?: error("MISSING_REQUEST"))
        JSObject().put("record", JSObject().put("id", row.id).put("title", row.title)).put("libraryId", target.libraryId)
    }
    @PluginMethod fun recordShare(call: PluginCall) = shareFile(call, attachment = false, share = true)
    @PluginMethod fun attachmentOpen(call: PluginCall) = shareFile(call, attachment = true, share = false)
    @PluginMethod fun attachmentShare(call: PluginCall) = shareFile(call, attachment = true, share = true)
    @PluginMethod fun recordAttachments(call: PluginCall) = run(call) {
        val row = repository.read(call.getString("recordId") ?: error("RECORD_ID_REQUIRED"))
        JSObject().put("items", attachmentDescriptors(row))
    }
    @PluginMethod fun attachmentImageRead(call: PluginCall) = run(call) {
        val recordId = call.getString("recordId") ?: error("RECORD_ID_REQUIRED")
        val directId = call.getString("attachmentId")
        val branchId = call.getString("branchId")
        val expectedHash = call.getString("expectedHash")?.lowercase()
        val target = call.getString("sourceTarget")
        if (branchId == null) repository.read(recordId)
        else if (repository.dao.branch(branchId) == null && repository.dao.record(recordId) == null)
            error("BRANCH_ATTACHMENT_WAITING_FOR_DOWNLOAD")
        if (directId != null) require(expectedHash?.matches(Regex("[a-f0-9]{64}")) == true) { "ATTACHMENT_HASH_REQUIRED" }
        if (branchId != null) {
            require(directId != null && target == null && expectedHash != null) { "BRANCH_ATTACHMENT_CONTEXT_REQUIRED" }
            val branch = repository.dao.branch(branchId)
            branch?.let { check(it.recordId == recordId) { "ATTACHMENT_CONTEXT_MISMATCH" } }
            val branchAttachment = repository.dao.branchAttachment(branchId, directId)
            val recordAttachment = repository.dao.attachments(recordId).firstOrNull { it.id == directId }
            val selected = when {
                branchAttachment != null && branch != null -> {
                    check(branchAttachment.hash.equals(expectedHash, ignoreCase = true)) { "ATTACHMENT_HASH_MISMATCH" }
                    check(branchAttachment.downloaded) { "BRANCH_ATTACHMENT_WAITING_FOR_DOWNLOAD" }
                    null
                }
                branchAttachment != null -> error("BRANCH_ATTACHMENT_WAITING_FOR_DOWNLOAD")
                recordAttachment != null && recordAttachment.hash.equals(expectedHash, ignoreCase = true) -> {
                    check(recordAttachment.downloaded) { "ATTACHMENT_NOT_AVAILABLE" }
                    recordAttachment
                }
                else -> error("BRANCH_ATTACHMENT_WAITING_FOR_DOWNLOAD")
            }
            val bytes = if (selected == null) repository.branchAttachmentBytes(branchId, directId)
                else repository.attachmentBytes(directId)
            check(bytes.size.toLong() == (branchAttachment?.byteLength ?: selected?.byteLength) &&
                io.github.wyf929597870.shiwen.library.LibraryAttachmentDraftStore.sha256(bytes) == expectedHash) {
                "ATTACHMENT_HASH_MISMATCH"
            }
            check(bytes.size in 1..8 * 1024 * 1024) { "IMAGE_TOO_LARGE" }
            val mimeType = imageMime(bytes)
            JSObject().put("mimeType", mimeType).put("byteLength", bytes.size).put("sha256", expectedHash)
                .put("dataBase64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP))
        } else {
        val mappedId = if (directId == null && !target.isNullOrBlank()) {
            require(target.length <= 2048 && !target.startsWith("/") && !Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(target)) { "INVALID_IMAGE_TARGET" }
            val provenance = repository.dao.provenance(recordId)?.json?.let(::JSONObject)
            val imported = provenance?.optJSONObject("import")
            val links = imported?.optJSONArray("links") ?: org.json.JSONArray()
            val original = android.net.Uri.decode(target).substringBefore('#').replace('\\', '/')
            val base = imported?.optString("sourceName", "")?.substringBeforeLast('/', "") ?: ""
            val normalized = java.nio.file.Paths.get(base, original).normalize().toString().replace('\\', '/')
            require(!normalized.startsWith("../") && normalized != ".." && !normalized.startsWith("/")) { "INVALID_IMAGE_TARGET" }
            val matches = (0 until links.length()).map { links.getJSONObject(it) }.filter {
                it.optString("relativePath") == normalized || it.optString("relativePath") == original
            }.mapNotNull { it.optString("targetAttachmentId").takeIf { value -> value.isNotBlank() && value != "null" } }.distinct()
            matches.singleOrNull()
        } else null
        val attachmentId = directId ?: mappedId ?: error("ATTACHMENT_ID_REQUIRED")
        val attachment = (if (mappedId != null) repository.dao.allAttachments() else repository.dao.attachments(recordId)).firstOrNull { it.id == attachmentId }
            ?: error("ATTACHMENT_NOT_FOUND")
        check(attachment.downloaded) { "ATTACHMENT_NOT_AVAILABLE" }
        check(attachment.byteLength in 1..8L * 1024 * 1024) { "IMAGE_TOO_LARGE" }
        if (expectedHash != null) check(attachment.hash.equals(expectedHash, ignoreCase = true)) { "ATTACHMENT_HASH_MISMATCH" }
        val bytes = repository.attachmentBytes(attachmentId)
        check(bytes.size.toLong() == attachment.byteLength && io.github.wyf929597870.shiwen.library.LibraryAttachmentDraftStore.sha256(bytes) == attachment.hash.lowercase()) {
            "ATTACHMENT_HASH_MISMATCH"
        }
        JSObject().put("mimeType", imageMime(bytes)).put("byteLength", bytes.size).put("sha256", attachment.hash.lowercase())
            .put("dataBase64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP))
        }
    }
    private fun imageMime(bytes: ByteArray): String = when {
        bytes.size >= 8 && bytes.copyOfRange(0, 8).contentEquals(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10)) -> "image/png"
        bytes.size >= 3 && bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte() -> "image/jpeg"
        bytes.size >= 6 && String(bytes, 0, 6, Charsets.US_ASCII) in setOf("GIF87a", "GIF89a") -> "image/gif"
        bytes.size >= 12 && String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
            String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
        else -> error("IMAGE_FORMAT_UNSUPPORTED")
    }
    private fun shareFile(call: PluginCall, attachment: Boolean, share: Boolean) = trusted({
        val admitted = generation.get()
        libraryExecutor.execute {
            try {
                val bound = currentRepository ?: libraryManager.active().also { currentRepository = it }
                check(call.getString("libraryId") == bound.libraryId && call.getLong("pageGeneration") == admitted &&
                    generation.get() == admitted) { "STALE_CONTEXT" }
                val files = io.github.wyf929597870.shiwen.library.LibraryFileTransfer(context)
                val english = context.getSharedPreferences("shiwen-appearance", 0).getString("language", "zh-CN") == "en"
                val intent = if (!attachment) io.github.wyf929597870.shiwen.library.LibraryImportExport(files)
                    .shareRecordIntent(bound, call.getString("id") ?: error("RECORD_ID_REQUIRED"), if (english) "Share Markdown" else "分享 Markdown")
                else {
                    val row = bound.read(call.getString("recordId") ?: error("RECORD_ID_REQUIRED"))
                    val id = call.getString("attachmentId") ?: error("ATTACHMENT_ID_REQUIRED")
                    val descriptors = org.json.JSONArray(row.attachmentDescriptorsJson)
                    val descriptor = (0 until descriptors.length()).map { descriptors.getJSONObject(it) }
                        .firstOrNull { it.optString("id") == id } ?: error("ATTACHMENT_NOT_FOUND")
                    files.attachmentIntent(descriptor.optString("name", "attachment"), descriptor.optString("mimeType"),
                        bound.attachmentBytes(id), share, if (english) "Open attachment" else "打开附件")
                }
                activity.runOnUiThread {
                    try {
                        check(generation.get() == admitted && currentRepository === bound) { "STALE_CONTEXT" }
                        activity.startActivity(intent)
                        call.resolve(JSObject().put(if (share) "shared" else "opened", true))
                    } catch (_: android.content.ActivityNotFoundException) { call.reject("NO_COMPATIBLE_APP") }
                    catch (error: Exception) { call.reject(error.message ?: "FILE_TRANSFER_FAILED") }
                }
            } catch (error: Exception) { call.reject(error.message ?: "FILE_TRANSFER_FAILED") }
        }
    }, call)
    private val generation = AtomicLong(System.currentTimeMillis())
    private val libraryManager by lazy { LibraryManager(context) }
    private val syncCoordinator by lazy { LibrarySyncCoordinator(context, libraryManager, nodeSettings) }
    private val recoveryCoordinatorDelegate = lazy { io.github.wyf929597870.shiwen.library.LibraryRecoveryCoordinator(context, libraryManager, nodeSettings, syncCoordinator) }
    private val recoveryCoordinator by recoveryCoordinatorDelegate
    @Volatile private var currentRepository: LibraryRepository? = null
    private val scopedRepository = ThreadLocal<LibraryRepository>()
    private val libraryExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val networkExecutor = java.util.concurrent.Executors.newCachedThreadPool()
    private val recordEditorDrafts by lazy { RecordEditorDraftStore(context) }
    private val repository: LibraryRepository get() = scopedRepository.get() ?: currentRepository ?: error("LIBRARY_NOT_READY")
    private val modelDialogOpen = AtomicBoolean(false)
    private val nodeSettings by lazy { NodeSettingsStore(context) }
    private val nodeMonitorDelegate = lazy { io.github.wyf929597870.shiwen.network.NodeMonitor(context, nodeSettings) }
    private val nodeMonitor by nodeMonitorDelegate
    override fun handleOnPause() { if (nodeMonitorDelegate.isInitialized()) nodeMonitor.stop(); super.handleOnPause() }
    private val nodeAgentActions by lazy { NodeAgentActions(nodeSettings) }
    private val nodeManagementActions by lazy { NodeManagementActions(NodeConnection(nodeSettings)) }
    private val nodeSessionDrafts by lazy { io.github.wyf929597870.shiwen.network.NodeSessionDraftStore(context) }
    private val externalDialogOpen = AtomicBoolean(false)
    private val refreshingNodes = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    override fun handleOnResume() {
        super.handleOnResume()
        nodeMonitor.start()
        networkExecutor.execute {
            runCatching {
                libraryManager.all().filter { it.role == "coordinated" && it.autoSync }.forEach { row ->
                    if (LibrarySyncWorkPolicy.wifiGate(row.syncConditionsJson, LibrarySyncScheduler.onWifi(context)) == LibrarySyncWorkPolicy.WifiGate.READY)
                        runCatching { syncCoordinator.syncNow(row.libraryId, "auto") }
                }
            }
        }
    }
    private fun refreshSelectedProfile() {
        val id = runCatching { nodeSettings.list().optString("activeId") }.getOrNull()
            ?.takeUnless { it.isBlank() || it == "null" } ?: return
        if (!refreshingNodes.add(id)) return
        val reservation = NodeConnection.reserveRefresh(id)
        java.util.concurrent.CompletableFuture.runAsync {
            try {
                NodeConnection(nodeSettings).refresh(id)
            } catch (_: Exception) {
                // Offline keeps the last verified snapshot; settings reports cached/not-synced.
            } finally { reservation.close(); refreshingNodes.remove(id) }
        }
    }
    private val agent get() = PhoneAgent.get(context, repository)
    private fun trusted(block: () -> Unit, call: PluginCall) {
        activity.runOnUiThread {
            val origin = Uri.parse(bridge.webView.url ?: "")
            if (bridge.serverUrl != null || origin.scheme != "https" || origin.host != "localhost"
                || origin.port !in listOf(-1, 443)) call.reject("UNTRUSTED_PAGE") else block()
        }
    }
    @PluginMethod fun leaveApp(call: PluginCall) = trusted({
        activity.moveTaskToBack(true)
        call.resolve()
    }, call)
    @PluginMethod fun appInfo(call: PluginCall) = trusted({
        try {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            @Suppress("DEPRECATION")
            val code = if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
            call.resolve(JSObject().put("versionName", info.versionName ?: "").put("versionCode", code))
        } catch (error: Exception) { call.reject(error.message ?: "APP_INFO_UNAVAILABLE") }
    }, call)
    private fun run(call: PluginCall, checkContext: Boolean = true, network: Boolean = false, action: () -> JSObject) {
        trusted({
            val admitted = generation.get()
            libraryExecutor.execute {
                val boundRepository = currentRepository ?: runCatching { libraryManager.active() }.getOrElse {
                    call.reject("LIBRARY_UNAVAILABLE"); return@execute
                }.also { currentRepository = it }
                if (checkContext && (call.getString("libraryId") != boundRepository.libraryId
                        || call.getLong("pageGeneration") != admitted)) { call.reject("STALE_CONTEXT"); return@execute }
                val work = Runnable {
                    scopedRepository.set(boundRepository)
                    try {
                        // Recheck at execution as bootstrap may have advanced while queued.
                        if (checkContext) check(generation.get() == admitted) { "STALE_CONTEXT" }
                        val result = action()
                        call.resolve(result)
                    } catch (error: Exception) { call.reject(error.message ?: "SAVE_FAILED") }
                    finally { scopedRepository.remove() }
                }
                if (network) networkExecutor.execute(work) else work.run()
            }
        }, call)
    }
    @PluginMethod fun bootstrap(call: PluginCall) = run(call, false) {
        io.github.wyf929597870.shiwen.library.LibraryClientArchive(context).restoreDrafts(repository)
        recoveryCoordinator // Resume unfinished recovery tasks once when the app opens.
        val next = generation.incrementAndGet()
        val context = repository.context()
        refreshSelectedProfile()
        JSObject().put("libraryId", context.libraryId).put("pageGeneration", next)
            .put("role", context.role).put("integrity", context.integrity).put("probe", false)
    }
    /** Read the active library's bound node, independently of the agent's selected node. */
    @PluginMethod fun libraryConnectionStatus(call: PluginCall) = run(call) {
        val row = repository.registryItem()
        val binding = repository.dao.meta("nodeBinding")?.let(::JSONObject)
        val state = if (row.role == "standalone") "local" else if (binding == null) "unbound" else {
            val node = runCatching { nodeSettings.get(binding.getString("nodeId")) }.getOrNull()
            when {
                node == null -> "unbound"
                node.optString("configRevision") != binding.optString("configRevision") -> "unbound"
                else -> node.optString("connectionState", "unknown")
            }
        }
        JSObject().put("libraryId", repository.libraryId).put("state", state).apply {
            put("recordChanges",repository.dao.discoveryCut())
            put("planChanges",repository.dao.meta("plan-changes") ?: "")
            if(row.role!="standalone"){
                val pool=io.github.wyf929597870.shiwen.library.PhoneExploration(repository)
                put("topicChanges",repository.dao.meta("topic-changes") ?: "")
                put("explorationCursor",pool.get("sync","cursor",area=pool.local)?.optLong("cursor")?:0)
            }
        }
    }
    @PluginMethod fun libraryList(call: PluginCall) = run(call, false) {
        val activeId = repository.libraryId
        val rows = libraryManager.all().map { row -> JSObject().put("libraryId", row.libraryId).put("name", row.name)
            .put("role", row.role).put("integrity", row.integrity).put("serverId", row.serverId ?: JSONObject.NULL)
            .put("epoch", row.epoch ?: JSONObject.NULL).put("lastSyncedAt", row.lastSyncedAt ?: JSONObject.NULL)
            .put("pendingCount", libraryManager.openLibrary(row.libraryId).dao.let { it.pendingOutbox(100_000).size + if (row.role=="standalone") 0 else it.pendingTopics() + it.pendingHighlights() })
            .put("activeId", activeId == row.libraryId) }
        JSObject().put("items", JSArray(rows)).put("activeId", activeId)
    }
    @PluginMethod fun librarySelect(call: PluginCall) = run(call, false) {
        check(call.getString("expectedLibraryId") == repository.libraryId &&
            call.getLong("expectedPageGeneration") == generation.get()) { "STALE_CONTEXT" }
        val targetId = call.getString("libraryId") ?: error("LIBRARY_ID_REQUIRED")
        io.github.wyf929597870.shiwen.library.LibraryClientArchive(context).restoreDrafts(libraryManager.openLibrary(targetId))
        val selected = libraryManager.select(targetId)
        currentRepository = selected
        val next = generation.incrementAndGet()
        val context = selected.context()
        JSObject().put("libraryId", context.libraryId).put("pageGeneration", next).put("role", context.role).put("integrity", context.integrity)
    }
    @PluginMethod fun libraryCreate(call: PluginCall) = run(call, false) {
        check(call.getString("expectedLibraryId") == repository.libraryId &&
            call.getLong("expectedPageGeneration") == generation.get()) { "STALE_CONTEXT" }
        val created = libraryManager.create(call.getString("name") ?: error("LIBRARY_NAME_REQUIRED"))
        currentRepository = created
        val next = generation.incrementAndGet()
        val context = created.context()
        JSObject().put("libraryId", context.libraryId).put("pageGeneration", next).put("role", context.role).put("integrity", context.integrity)
    }
    @PluginMethod fun libraryConnect(call: PluginCall) = run(call, network = true) {
        JSObject(syncCoordinator.connect(call.getString("nodeId") ?: error("NODE_ID_REQUIRED")).toString())
    }
    @PluginMethod fun syncNow(call: PluginCall) = run(call, network = true) {
        if ((call.getString("mode") ?: "manual") == "manual") refreshSelectedProfile()
        JSObject(syncCoordinator.syncNow(repository.libraryId, call.getString("mode") ?: "manual").toString())
    }
    @PluginMethod fun syncProgress(call: PluginCall) = run(call, checkContext = false) {
        check(call.getString("boundLibraryId") == repository.libraryId &&
            call.getLong("pageGeneration") == generation.get()) { "STALE_CONTEXT" }
        val target = call.getString("targetLibraryId") ?: repository.libraryId
        JSObject(syncCoordinator.progress(target, call.getString("operationId") ?: error("OPERATION_ID_REQUIRED")).toString())
    }
    @PluginMethod fun syncStatus(call: PluginCall) = run(call) {
        JSObject(syncCoordinator.status(repository.libraryId).toString())
    }
    @PluginMethod fun librarySettingsGet(call: PluginCall) = run(call) {
        val row = libraryManager.row(repository.libraryId)
        check(LibrarySyncWorkPolicy.wifiOnlySetting(row.syncConditionsJson) != null) { "INVALID_SYNC_SETTINGS" }
        val conditions = JSONObject(row.syncConditionsJson)
        JSObject().put("libraryId", row.libraryId).put("autoSync", row.autoSync).put("backgroundSync", row.backgroundSync)
            .put("conditions", conditions)
    }
    @PluginMethod fun librarySettingsUpdate(call: PluginCall) = run(call) {
        val old = libraryManager.row(repository.libraryId)
        val auto = call.getBoolean("autoSync") ?: old.autoSync
        val background = call.getBoolean("backgroundSync") ?: old.backgroundSync
        val incomingConditions = call.getObject("conditions")
        val wifiOnly = if (incomingConditions?.has("wifiOnly") == true)
            incomingConditions.opt("wifiOnly") as? Boolean ?: error("INVALID_SYNC_SETTINGS")
        else LibrarySyncWorkPolicy.wifiOnlySetting(old.syncConditionsJson) ?: error("INVALID_SYNC_SETTINGS")
        require(!background || auto) { "BACKGROUND_SYNC_REQUIRES_AUTO_SYNC" }
        val conditions = JSONObject(old.syncConditionsJson).put("wifiOnly", wifiOnly)
        libraryManager.update(old.copy(autoSync = auto, backgroundSync = background, syncConditionsJson = conditions.toString()))
        LibrarySyncScheduler.refresh(context, LibrarySyncWorkPolicy.shouldSchedule(libraryManager.all()))
        JSObject().put("libraryId", old.libraryId).put("autoSync", auto).put("backgroundSync", background)
            .put("conditions", conditions)
    }
    @PluginMethod fun syncConflicts(call: PluginCall) = run(call) {
        val offset = call.getString("cursor")?.toIntOrNull() ?: 0
        val limit = call.getInt("limit") ?: 30
        require(offset >= 0 && limit in 1..100) { "INVALID_CONFLICT_PAGE" }
        val rows = repository.dao.conflicts(limit + 1, offset)
        val hasMore = rows.size > limit
        val items = rows.take(limit).map { conflict ->
            val snapshot = runCatching { JSONObject(conflict.localJson) }.getOrDefault(JSONObject())
            val local = snapshot.optJSONObject("record") ?: snapshot.optJSONObject("payload") ?: snapshot
            val row = repository.dao.record(conflict.recordId)
            JSObject().put("id", conflict.id).put("recordId", conflict.recordId).put("operationId", conflict.operationId)
                .put("title", local.optString("title").takeIf { it.isNotBlank() } ?: row?.title ?: "")
                .put("kind", local.optString("kind").takeIf { it.isNotBlank() } ?: row?.kind ?: "")
                .put("contentDay", local.optString("contentDay").takeIf { it.isNotBlank() && it != "null" } ?: row?.contentDay ?: JSONObject.NULL)
                .put("remoteRevision", conflict.remoteRevision ?: JSONObject.NULL).put("state", conflict.state)
                .put("createdAt", conflict.createdAt)
        }
        JSObject().put("items", JSArray(items)).put("nextCursor", if (hasMore) (offset + limit).toString() else JSONObject.NULL)
    }
    @PluginMethod fun syncConflictRead(call: PluginCall) = run(call) {
        val conflict = repository.readConflictWithBootstrapRevision(call.getString("conflictId") ?: error("SYNC_CONFLICT_ID_REQUIRED"))
        val localSnapshot = JSONObject(conflict.localJson)
        val remoteSnapshot = JSONObject(conflict.remoteJson)
        val localRecord = localSnapshot.optJSONObject("record") ?: localSnapshot.optJSONObject("payload") ?: localSnapshot
        val remoteRecord = remoteSnapshot.optJSONObject("record") ?: remoteSnapshot.optJSONObject("currentRecord") ?: remoteSnapshot
        val head = repository.dao.remoteHead(conflict.recordId)
        val current = repository.dao.record(conflict.recordId)
        val storedHead = remoteSnapshot.optJSONObject("currentHead") ?: remoteRecord
        val oldVersion = storedHead.optString("versionId").takeIf { it.isNotBlank() && it != "null" }
        val oldChange = storedHead.optString("changeId").takeIf { it.isNotBlank() && it != "null" }
        val localVersion = localRecord.optString("versionId").takeIf { it.isNotBlank() && it != "null" }
        val localChanged = current != null && if (localVersion != null) localVersion != current.versionId else
            localRecord.has("markdown") && (localRecord.optString("markdown") != current.markdown ||
                localRecord.optString("title") != current.title || localRecord.optString("kind") != current.kind ||
                localRecord.optBoolean("deleted") != current.deleted)
        val unknownIdentityChanged = head != null && conflict.remoteRevision == head.revision && oldVersion == null && oldChange == null &&
            !runCatching { io.github.wyf929597870.shiwen.library.sameConflictSnapshot(remoteRecord, JSONObject(head.recordJson)) }.getOrDefault(false)
        val changed = localChanged || unknownIdentityChanged || (head != null && (conflict.remoteRevision != head.revision ||
            (oldVersion != null && oldVersion != head.versionId) || (oldChange != null && oldChange != head.changeId)))
        val latest = if (head != null && head.revision > 0 && !head.versionId.isNullOrBlank() && head.versionId != "null" && current != null)
            JSObject().put("revision", head.revision).put("versionId", head.versionId)
                .put("changeId", head.changeId ?: JSONObject.NULL).put("localRevision", current.revision) else null
        val dto = JSObject().put("headChanged", changed).put("latestHead", latest ?: JSONObject.NULL)
            .put("id", conflict.id).put("recordId", conflict.recordId).put("operationId", conflict.operationId)
            .put("base", JSONObject(conflict.baseJson)).put("local", localRecord).put("remote", remoteRecord)
            .put("localVersion", localSnapshot.optJSONObject("version") ?: JSONObject.NULL)
            .put("localOperation", localSnapshot.optJSONObject("operation") ?: JSONObject.NULL)
            .put("remoteVersion", remoteSnapshot.optJSONObject("currentVersion") ?: JSONObject.NULL)
            .put("remoteRevision", conflict.remoteRevision ?: JSONObject.NULL).put("state", conflict.state).put("createdAt", conflict.createdAt)
        JSObject().put("conflict", dto)
    }
    @PluginMethod fun syncConflictRefresh(call: PluginCall) = run(call) {
        val conflictId = call.getString("conflictId") ?: error("SYNC_CONFLICT_ID_REQUIRED")
        val revision = io.github.wyf929597870.shiwen.library.parseRemoteRevision(call.data.opt("expectedRemoteRevision"))
            ?: error("SYNC_REMOTE_REVISION_REQUIRED")
        val versionId = call.getString("expectedVersionId") ?: error("SYNC_REMOTE_VERSION_MISSING")
        val localRevision = io.github.wyf929597870.shiwen.library.parseRemoteRevision(call.data.opt("expectedLocalRevision"))
            ?: error("RECORD_REVISION_REQUIRED")
        val changeId = call.getString("expectedChangeId")?.takeIf { it.isNotBlank() && it != "null" }
        val refreshed = repository.refreshConflictSnapshot(conflictId, revision, versionId, changeId, localRevision)
        JSObject().put("conflictId", refreshed.id)
    }
    @PluginMethod fun syncConflictResolve(call: PluginCall) = run(call) {
        val conflictId = call.getString("conflictId") ?: error("SYNC_CONFLICT_ID_REQUIRED")
        val requestId = call.getString("requestId") ?: error("MISSING_REQUEST")
        val expectedRemoteRevision = io.github.wyf929597870.shiwen.library.parseRemoteRevision(call.data.opt("expectedRemoteRevision"))
            ?: error("SYNC_REMOTE_REVISION_REQUIRED")
        val conflict = checkNotNull(repository.dao.conflict(conflictId)) { "SYNC_CONFLICT_NOT_FOUND" }
        check(conflict.state == "open") { "SYNC_CONFLICT_NOT_OPEN" }
        check(conflict.remoteRevision == expectedRemoteRevision) { "CONFLICT_HEAD_CHANGED" }
        val expectedLocal = if (call.data.has("expectedLocalRevision"))
            io.github.wyf929597870.shiwen.library.parseRemoteRevision(call.data.opt("expectedLocalRevision"))
                ?: error("RECORD_REVISION_REQUIRED") else null
        val resolution = call.getObject("resolution") ?: error("SYNC_RESOLUTION_REQUIRED")
        val kind = resolution.optString("kind")
        val remote = repository.dao.remoteHead(conflict.recordId)
        if (kind != "keep-remote") {
            check(remote?.revision == expectedRemoteRevision) { "CONFLICT_HEAD_CHANGED" }
            val storedRemote = JSONObject(conflict.remoteJson)
            val expectedHead = storedRemote.optJSONObject("currentHead") ?: storedRemote
            val expectedVersion = expectedHead.optString("versionId").takeIf { it.isNotBlank() && it != "null" }
            val expectedChange = expectedHead.optString("changeId").takeIf { it.isNotBlank() && it != "null" }
            if (expectedVersion != null) check(remote?.versionId == expectedVersion) { "CONFLICT_HEAD_CHANGED" }
            if (expectedChange != null) check(remote?.changeId == expectedChange) { "CONFLICT_HEAD_CHANGED" }
        }
        val record = when (kind) {
            "keep-remote" -> repository.resolveConflictRemote(conflictId, expectedRemoteRevision, requestId, expectedLocal)
            "keep-local" -> {
                val currentRemote = checkNotNull(remote) { "SYNC_REMOTE_HEAD_MISSING" }
                val current = repository.read(conflict.recordId)
                check(expectedLocal == null || current.revision == expectedLocal) { "CONFLICT_HEAD_CHANGED" }
                val patch = JSONObject().put("title", current.title).put("markdown", current.markdown).put("kind", current.kind)
                    .put("origin", current.origin).put("processing", current.processing)
                    .put("contentDay", current.contentDay ?: JSONObject.NULL).put("dateBasis", current.dateBasis)
                    .put("url", current.url ?: JSONObject.NULL).put("annotation", current.annotation ?: JSONObject.NULL)
                    .put("stage", current.stage ?: "draft").put("sourceIds", JSArray(current.sourceIdsJson)).put("sources", JSArray(current.sourcesJson))
                    .put("attachmentDescriptors", JSArray(current.attachmentDescriptorsJson)).put("deleted", current.deleted)
                repository.update(current.id, current.revision, requestId, patch, currentRemote, "resolve", conflictId)
            }
            "merge" -> {
                val currentRemote = checkNotNull(remote) { "SYNC_REMOTE_HEAD_MISSING" }
                val incoming = resolution.optJSONObject("record") ?: error("SYNC_MERGE_RECORD_REQUIRED")
                check(incoming.optString("id") == conflict.recordId) { "SYNC_MERGE_RECORD_MISMATCH" }
                val allowed = setOf("title", "kind", "markdown", "contentDay", "dateBasis", "url", "annotation", "stage", "processing")
                val patch = JSONObject(); val keys = incoming.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    if (key in allowed) patch.put(key, incoming.get(key))
                    else if (key !in setOf("id", "origin", "sources", "sourceIds", "attachmentDescriptors", "createdAt", "updatedAt", "deleted"))
                        error("INVALID_RECORD_FIELD")
                }
                val current = repository.read(conflict.recordId)
                check(expectedLocal == null || current.revision == expectedLocal) { "CONFLICT_HEAD_CHANGED" }
                repository.update(current.id, current.revision, requestId, patch, currentRemote, "resolve", conflictId)
            }
            else -> error("SYNC_RESOLUTION_INVALID")
        }
        JSObject().put("record", json(record, true)).put("syncState", record.syncState)
            .put("receipt", JSObject().put("status", "applied").put("recordId", record.id))
    }
    @PluginMethod fun settingsGet(call: PluginCall) = run(call) {
        val preferences = context.getSharedPreferences("shiwen-appearance", android.content.Context.MODE_PRIVATE)
        JSObject().put("language", preferences.getString("language", "zh-CN"))
            .put("theme", preferences.getString("theme", "system"))
            .put("systemDark", (context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES)
    }
    @PluginMethod fun settingsUpdate(call: PluginCall) = run(call) {
        val preferences = context.getSharedPreferences("shiwen-appearance", android.content.Context.MODE_PRIVATE)
        val language = call.getString("language") ?: preferences.getString("language", "zh-CN")!!
        val theme = call.getString("theme") ?: preferences.getString("theme", "system")!!
        require(language in setOf("zh-CN", "en") && theme in setOf("system", "light", "dark")) { "INVALID_APPEARANCE" }
        check(preferences.edit().putString("language", language).putString("theme", theme).commit()) { "SETTINGS_SAVE_FAILED" }
        activity.runOnUiThread { (activity as? io.github.wyf929597870.shiwen.MainActivity)?.applySystemBars() }
        JSObject().put("language", language).put("theme", theme)
            .put("systemDark", (context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES)
    }
    @PluginMethod fun review(call: PluginCall) = run(call) {
        JSObject(io.github.wyf929597870.shiwen.library.LibraryReview(repository)
            .read(call.getString("period") ?: "7", call.getString("month")).toString())
    }
    @PluginMethod fun correctRecordOrigin(call: PluginCall) = run(call) {
        json(repository.update(call.getString("id") ?: "", call.getLong("revision") ?: error("INVALID_REVISION"),
            call.getString("requestId") ?: error("MISSING_REQUEST"), JSONObject().put("origin", call.getString("origin") ?: error("INVALID_ORIGIN")), allowOriginCorrection = true), true)
    }
    @PluginMethod fun originalVersionInfo(call: PluginCall) = run(call) {
        JSObject(repository.originalVersionInfo(call.getString("id") ?: "").toString())
    }
    @PluginMethod fun annotationCreate(call: PluginCall) = run(call) {
        val input = JSONObject().put("attachmentDescriptors", call.data.optJSONArray("attachmentDescriptors") ?: org.json.JSONArray())
        val request = call.getString("requestId") ?: error("MISSING_REQUEST")
        val staged = if (repository.receipt(request) != null) emptyList() else stagedAttachments(call, input)
        json(repository.annotationCreate(call.getString("originalId") ?: "", call.getString("originalVersionId") ?: "",
            call.getString("originalContentHash"), call.getString("title") ?: "", call.getString("body") ?: "",
            request, input.getJSONArray("attachmentDescriptors"), staged), true)
    }
    @PluginMethod fun annotationList(call: PluginCall) = run(call) {
        JSObject().put("items", JSArray(repository.annotationList(call.getString("originalId") ?: "", call.getBoolean("deleted") == true).map { json(it, true) }))
    }
    @PluginMethod fun annotationRead(call: PluginCall) = run(call) { json(repository.annotationRead(call.getString("id") ?: ""), true) }
    @PluginMethod fun annotationUpdate(call: PluginCall) = run(call) {
        val patch = JSONObject()
        call.getString("title")?.let { patch.put("title", it) }
        call.getString("body")?.let { patch.put("markdown", it) }
        call.data.optJSONArray("attachmentDescriptors")?.let { patch.put("attachmentDescriptors", it) }
        val request = call.getString("requestId") ?: error("MISSING_REQUEST")
        val staged = if (repository.receipt(request) != null) emptyList() else stagedAttachments(call, patch)
        json(repository.annotationUpdate(call.getString("id") ?: "", call.getLong("revision") ?: error("INVALID_REVISION"),
            request, patch, staged), true)
    }
    @PluginMethod fun annotationDelete(call: PluginCall) = run(call) { annotationDeleted(call, true) }
    @PluginMethod fun annotationRestore(call: PluginCall) = run(call) { annotationDeleted(call, false) }
    private fun annotationDeleted(call: PluginCall, deleted: Boolean): JSObject = json(repository.annotationSetDeleted(
        call.getString("id") ?: "", call.getLong("revision") ?: error("INVALID_REVISION"),
        call.getString("requestId") ?: error("MISSING_REQUEST"), deleted), true)
    @PluginMethod fun reviewPreview(call: PluginCall) = run(call) {
        JSObject(io.github.wyf929597870.shiwen.library.LibraryReview(repository)
            .preview(call.getString("period") ?: "7", call.getString("month")).toString())
    }
    @PluginMethod fun phoneSemanticStatus(call: PluginCall) = run(call, network = true) {
        JSObject(repository.semanticSearch.status(call.getBoolean("start") == true, call.getBoolean("retry") == true).toString())
    }
    @PluginMethod fun phoneSemanticSearch(call: PluginCall) = run(call, network = true) {
        JSObject(repository.semanticSearch.search(call.data).toString())
    }
    @PluginMethod fun workspaceSearch(call: PluginCall) = run(call, network = true) {
        JSObject(io.github.wyf929597870.shiwen.library.WorkspaceSearch(repository).search(call.data).toString())
    }
    @PluginMethod fun collectionHighlights(call: PluginCall) = run(call) {
        val method = call.getString("method") ?: error("MISSING_METHOD")
        val result = io.github.wyf929597870.shiwen.library.CollectionHighlights(repository).perform(method,call.getObject("args") ?: JSObject())
        val row = repository.registryItem()
        if (method=="highlightSave" && row.role=="coordinated" && row.integrity=="complete" && row.autoSync &&
            LibrarySyncWorkPolicy.wifiGate(row.syncConditionsJson,LibrarySyncScheduler.onWifi(context))==LibrarySyncWorkPolicy.WifiGate.READY)
            runCatching { syncCoordinator.syncNow(row.libraryId,"auto") }
        JSObject().put("result",result)
    }
    @PluginMethod fun workspacePlans(call: PluginCall) = run(call) {
        val result=io.github.wyf929597870.shiwen.library.PlanSync(repository).perform(call.data)
        val row=repository.registryItem()
        if(call.getString("method") !in setOf("read","records") && row.role=="coordinated" && row.integrity=="complete" && row.autoSync &&
            LibrarySyncWorkPolicy.wifiGate(row.syncConditionsJson,LibrarySyncScheduler.onWifi(context))==LibrarySyncWorkPolicy.WifiGate.READY)
            runCatching { syncCoordinator.syncNow(row.libraryId,"auto") }
        JSObject().put("result",result)
    }
    @PluginMethod fun workspaceThemes(call: PluginCall) = run(call) {
        val themes = io.github.wyf929597870.shiwen.library.WorkspaceThemes(repository)
        val result = themes.perform(call.data)
        if (call.getString("method") in setOf("themeWeekStart","themeWeekWrite","themeSave","themeDelete","themeMemberAdd","themeMemberRemove")) {
            val row = repository.registryItem()
            if (row.role=="coordinated" && row.integrity=="complete" && row.autoSync &&
                LibrarySyncWorkPolicy.wifiGate(row.syncConditionsJson,LibrarySyncScheduler.onWifi(context))==LibrarySyncWorkPolicy.WifiGate.READY)
                runCatching { syncCoordinator.syncNow(row.libraryId,"auto") }
        }
        JSObject().put("result",result)
    }
    @PluginMethod fun explorationCall(call:PluginCall)=run(call){
        val method=call.getString("method")?:error("MISSING_METHOD")
        val pool=io.github.wyf929597870.shiwen.library.PhoneExploration(repository)
        if(pool.bound){
            val binding=repository.dao.meta("nodeBinding")?.let(::JSONObject)
            val node=binding?.let { runCatching {nodeSettings.get(it.getString("nodeId"))}.getOrNull() }
            if(node!=null)check(node.optString("configRevision")==binding.getString("configRevision") &&
                node.optString("connectionState") !in setOf("login-required","identity-mismatch")){"请先重新验证这台电脑，再打开探索池。"}
        }
        val result=pool.execute(method,call.getObject("args")?:JSObject())
        if(!pool.bound && method=="shiwen_exploration_import")
            io.github.wyf929597870.shiwen.library.PhoneDiscoveryWorker.enqueue(context,repository.libraryId)
        if(pool.bound && (method=="explorationConflictResolve" || method in setOf("shiwen_exploration_step","shiwen_exploration_review","shiwen_exploration_respond","shiwen_exploration_place","shiwen_exploration_suggest")))
            runCatching { syncCoordinator.syncNow(repository.libraryId,"auto") }
        JSObject().put("result",result)
    }
    @PluginMethod fun phoneRecSnapshot(call: PluginCall) = run(call) {
        val row = repository.registryItem()
        check(row.role != "standalone" && !row.serverId.isNullOrBlank() && !row.epoch.isNullOrBlank()
            && row.serverId == call.getString("serverId") && row.epoch == call.getString("epoch")) { "STALE_CONTEXT" }
        val key = "bound-recommendations:${row.serverId}:${row.epoch}"
        val incoming = call.getObject("snapshot")
        if (incoming != null) {
            check(incoming.getJSONObject("settings").getString("libraryId") == row.libraryId) { "STALE_CONTEXT" }
            // Split by character count to stay below Android's CursorWindow row size.
            val text = incoming.toString()
            repository.db.runInTransaction {
                val stamp = incoming.getLong("stamp")
                val header = repository.dao.meta(key)?.let(::JSONObject)
                if (header == null || header.getLong("stamp") <= stamp) {
                    val chunks = mutableListOf<String>()
                    var start = 0
                    while (start < text.length) {
                        var end = minOf(text.length, start + 160000)
                        if (end < text.length && text[end - 1].isHighSurrogate()) end--
                        chunks.add(text.substring(start, end))
                        start = end
                    }
                    chunks.forEachIndexed { i, chunk ->
                        repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta("$key:$i",chunk))
                    }
                    for (i in chunks.size until (header?.getInt("count") ?: 0))
                        repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta("$key:$i",""))
                    repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta(key,
                        JSONObject().put("stamp",stamp).put("count",chunks.size).toString()))
                }
            }
            JSObject().put("value",true)
        } else {
            val data = repository.db.runInTransaction(java.util.concurrent.Callable {
                repository.dao.meta(key)?.let(::JSONObject)?.let { header ->
                    buildString { repeat(header.getInt("count")) { i -> append(checkNotNull(repository.dao.meta("$key:$i"))) } }
                }
            })
            JSObject().put("value", data?.let(::JSONObject) ?: JSONObject.NULL)
        }
    }
    private fun recKey(key: String): String {
        require(key == "state" || key.matches(Regex("card-[a-f0-9]{64}|receipt-[a-f0-9-]{36}"))) { "INVALID_RECOMMENDATION_KEY" }
        return "phone-recommendation:$key"
    }
    @PluginMethod fun phoneRecData(call: PluginCall) = run(call) {
        check(repository.registryItem().role == "standalone") { "请使用电脑推荐" }
        val key = recKey(call.getString("key").orEmpty())
        val stored = repository.dao.meta(key)
        JSObject().put("value", stored?.let(::JSONObject) ?: JSONObject.NULL)
    }
    @PluginMethod fun phoneRecCommit(call: PluginCall) = run(call) {
        check(repository.registryItem().role == "standalone") { "请使用电脑推荐" }
        val state = call.getObject("state") ?: error("INVALID_STATE")
        val expected = call.getInt("expected") ?: error("MISSING_REVISION")
        repository.db.runInTransaction {
            val old = repository.dao.meta(recKey("state"))?.let(::JSONObject)
            check((old?.getInt("version") ?: 0) == expected && state.getInt("version") == expected + 1) { "推荐已更新，请重试" }
            call.getObject("card")?.let { card ->
                repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta(recKey("card-" + card.getString("cardId")), card.toString()))
            }
            call.getObject("receipt")?.let { receipt ->
                repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta(recKey(receipt.getString("key").orEmpty()),receipt.toString()))
            }
            repository.dao.putMeta(io.github.wyf929597870.shiwen.library.LibraryMeta(recKey("state"), state.toString()))
        }
        JSObject().put("saved", true)
    }
    @PluginMethod fun phoneRecSources(call: PluginCall) = run(call) {
        check(repository.registryItem().role == "standalone")
        val rows = repository.dao.recommendationBatch(call.getString("after").orEmpty())
        JSObject().put("rows", JSArray(rows.map { row ->
            JSONObject().put("id", row.id).put("title", row.title).put("kind", row.kind)
                .put("revision", row.revision).put("updated", row.updatedAt).put("origin", row.origin)
                .put("contentDay", row.contentDay ?: JSONObject.NULL).put("annotation", row.annotation ?: JSONObject.NULL)
                .put("sourceSpans", org.json.JSONArray(row.sourcesJson)).put("markdown",row.markdown)
        }))
    }
    @PluginMethod fun phoneRecAction(call: PluginCall) = run(call) {
        val result = io.github.wyf929597870.shiwen.library.PhoneRecommendationAction(repository).perform(
            call.getString("method").orEmpty(), call.getObject("args") ?: error("INVALID_ACTION"),
            call.getArray("quotes") ?: JSArray())
        JSObject(result.toString())
    }
    @PluginMethod fun phoneRecAnalyze(call: PluginCall) = run(call, network = true) {
        check(repository.registryItem().role == "standalone")
        val settings = repository.dao.meta(recKey("state"))?.let(::JSONObject) ?: error("请先开启推荐")
        check(settings.optBoolean("enabled") && settings.getInt("revision") == call.getInt("revision")) { "推荐设置已变化" }
        agent.generateFromPassages(call.getString("instruction").orEmpty(), call.getString("input").orEmpty(), 4096)
    }
    @PluginMethod fun workspaceRemote(call: PluginCall) = run(call, network = true) {
        val row = repository.registryItem()
        val binding = repository.dao.meta("nodeBinding")?.let(::JSONObject) ?: error("请先连接此资料库的电脑")
        check(row.role != "standalone") { "独立资料库使用本机搜索和主题" }
        val method = call.getString("method") ?: error("缺少操作")
        val args = call.getObject("args") ?: JSObject()
        val value = NodeConnection(nodeSettings).workspace(binding.getString("nodeId"),
            binding.getString("configRevision"), repository.libraryId, repository.deviceId,
            checkNotNull(row.epoch), checkNotNull(row.serverId), method, args)
        JSObject().put("result", value)
    }
    @PluginMethod fun recordList(call: PluginCall) = run(call) {
        val offset = call.getString("cursor")?.toIntOrNull() ?: call.getInt("offset") ?: 0
        require(offset >= 0)
        val rows = repository.list(call.getString("query") ?: "", call.getString("kind"), call.getBoolean("deleted") == true,
            call.getInt("limit") ?: 30, offset, call.getString("excludeKind"), call.getString("section"))
        JSObject().put("items", JSArray(rows.map { json(it, false) }))
            .put("nextCursor", if (rows.size == (call.getInt("limit") ?: 30)) (offset + rows.size).toString() else JSONObject.NULL)
    }
    @PluginMethod fun recordReferenceTitles(call: PluginCall) = run(call) {
        val ids = call.getArray("ids") ?: error("SOURCE_IDS_REQUIRED")
        require(ids.length() <= 500) { "TOO_MANY_SOURCES" }
        val rows = repository.dao.referenceTitles((0 until ids.length()).map(ids::getString))
        JSObject().put("items", JSArray(rows.map { JSObject().put("id",it.id).put("title",it.title).put("deleted",it.deleted) }))
    }
    @PluginMethod fun recordRead(call: PluginCall) = run(call) {
        val row = repository.read(call.getString("id") ?: "")
        json(row, true).apply {
            val imported = repository.dao.provenance(row.id)?.json?.let(::JSONObject)?.optJSONObject("import")
            val links = imported?.optJSONArray("links")
            if (imported != null && links != null) {
                val records = JSArray()
                for (i in 0 until links.length()) {
                    val link = links.optJSONObject(i) ?: continue
                    if (!link.isNull("targetRecordId") && !link.isNull("relativePath")) {
                        records.put(JSObject().put("path", link.getString("relativePath")).put("record", link.getString("targetRecordId")))
                    }
                }
                put("importInfo", JSObject().put("path", imported.optString("sourceName")).put("links", records))
            }
        }
    }
    @PluginMethod fun recordCreate(call: PluginCall) = run(call) {
        val input = call.getObject("record") ?: error("RECORD_REQUIRED")
        val generation = call.data.opt("localGeneration") as? Number ?: error("INVALID_GENERATION")
        val staged = stagedAttachments(call, input)
        val record = repository.create(call.getString("requestId") ?: error("MISSING_REQUEST"), input,
            generation.toLong(), stagedAttachments = staged)
        JSObject().put("record", json(record, true)).put("syncState", record.syncState)
            .put("receipt", JSObject().put("status", "applied").put("recordId", record.id))
    }
    @PluginMethod fun recordUpdate(call: PluginCall) = run(call) {
        val expected = call.data.opt("expectedRevision") as? Number ?: error("INVALID_REVISION")
        val patch = call.getObject("patch") ?: error("RECORD_PATCH_REQUIRED")
        val staged = stagedAttachments(call, patch)
        val requestId = call.getString("requestId") ?: error("MISSING_REQUEST")
        val record = try { repository.update(call.getString("id") ?: "", expected.toLong(), requestId,
            patch, stagedAttachments = staged) } catch (error: IllegalStateException) {
            if (error.message == "JOURNAL_DAY_EXISTS") call.getString("draftSlot")?.let { recordEditorDrafts.releaseRejected(repository.libraryId, it, requestId) }
            throw error
        }
        JSObject().put("record", json(record, true)).put("syncState", record.syncState)
    }
    @PluginMethod fun recordDelete(call: PluginCall) = run(call) {
        val expected = call.data.opt("expectedRevision") as? Number ?: error("INVALID_REVISION")
        val record = repository.remove(call.getString("id") ?: "", expected.toLong(), call.getString("requestId") ?: error("MISSING_REQUEST"))
        JSObject().put("record", json(record, true)).put("syncState", record.syncState)
    }
    @PluginMethod fun recordRestore(call: PluginCall) = run(call) {
        val expected = call.data.opt("expectedRevision") as? Number ?: error("INVALID_REVISION")
        val record = repository.update(call.getString("id") ?: "", expected.toLong(), call.getString("requestId") ?: error("MISSING_REQUEST"),
            JSONObject().put("deleted", false))
        JSObject().put("record", json(record, true)).put("syncState", record.syncState)
    }
    @PluginMethod fun recordVersions(call: PluginCall) = run(call) {
        val rows = repository.versions(call.getString("id") ?: "").map { row -> JSObject().put("id", row.id)
            .put("recordId", row.recordId).put("revision", row.revision).put("markdown", row.markdown)
            .put("title", row.title).put("createdAt", row.createdAt).put("reason", row.reason)
            .put("doc", row.docJson?.let { JSONObject(it) } ?: JSONObject.NULL) }
        JSObject().put("items", JSArray(rows))
    }
    @PluginMethod fun recordDraftRead(call: PluginCall) = run(call) {
        JSObject(recordEditorDrafts.read(repository.libraryId,
            call.getString("slot") ?: error("RECORD_DRAFT_SLOT_REQUIRED")).toString())
    }
    @PluginMethod fun legacyAnnotationDrafts(call: PluginCall) = run(call) {
        JSObject().put("recordIds", recordEditorDrafts.pendingAnnotationSlots(repository.libraryId))
    }
    @PluginMethod fun recordDraftSave(call: PluginCall) = run(call) {
        val pending = call.getObject("pendingMutation")
        JSObject(recordEditorDrafts.save(repository.libraryId, call.getString("slot") ?: error("RECORD_DRAFT_SLOT_REQUIRED"),
            call.getString("requestId") ?: error("MISSING_REQUEST"), generationArg(call),
            call.getObject("content") ?: error("RECORD_DRAFT_CONTENT_REQUIRED"), pending).toString())
    }
    @PluginMethod fun recordDraftAcknowledge(call: PluginCall) = run(call) {
        JSObject(recordEditorDrafts.acknowledge(repository.libraryId, call.getString("slot") ?: error("RECORD_DRAFT_SLOT_REQUIRED"),
            call.getString("requestId") ?: error("MISSING_REQUEST"), generationArg(call)).toString())
    }
    @PluginMethod fun list(call: PluginCall) = run(call) {
        val offset = call.getInt("offset") ?: 0
        require(offset >= 0)
        val rows = repository.list(limit = 30, offset = offset)
        JSObject().put("items", JSArray(rows.map { json(it, false) })).put("nextOffset", if (rows.size == 30) offset + 30 else null)
    }
    @PluginMethod fun read(call: PluginCall) = run(call) {
        json(repository.read(call.getString("id") ?: ""), true)
    }
    private fun draft(call: PluginCall): ProbeDraft = ProbeDraft(requestId = call.getString("requestId") ?: error("MISSING_REQUEST"),
        title = call.getString("title") ?: "", markdown = call.getString("markdown") ?: "",
        kind = call.getString("kind") ?: "journal", generation = generationArg(call))
    private fun generationArg(call: PluginCall): Long {
        val value = call.data.opt("localGeneration") as? Number ?: error("INVALID_GENERATION")
        val exact = value.toDouble()
        require(exact.isFinite() && exact >= 0 && exact <= 9007199254740991.0 && exact == value.toLong().toDouble())
        return value.toLong()
    }
    @PluginMethod fun save(call: PluginCall) = run(call) {
        val draft = draft(call)
        json(repository.saveLegacyDraft(draft), false)
    }
    @PluginMethod fun receipt(call: PluginCall) = run(call) {
        val row = repository.receipt(call.getString("requestId") ?: "")
        if (row == null) JSObject().put("status", "unknown") else JSObject().put("status", row.status).put("recordId", row.recordId)
    }
    @PluginMethod fun saveDraft(call: PluginCall) = run(call) {
        val draft = draft(call); UUID.fromString(draft.requestId)
        require(draft.markdown.length <= 1_000_000 && draft.title.length <= 200 && draft.generation >= 0)
        repository.saveDraft(draft.requestId, draft.title, draft.markdown, draft.kind, draft.generation)
        JSObject().put("saved", true)
    }
    @PluginMethod fun readDraft(call: PluginCall) = run(call) {
        val d = repository.readDraft()
        if (d == null) JSObject().put("draft", null) else JSObject().put("draft", JSObject()
            .put("requestId", d.requestId).put("title", d.title).put("markdown", d.markdown)
            .put("kind", d.kind).put("localGeneration", d.generation))
    }
    @PluginMethod fun reviewFollowups(call: PluginCall) = run(call, network = true) {
        agent.reviewFollowups(call.getString("instruction").orEmpty(), call.getString("input").orEmpty())
    }
    @PluginMethod fun modelConfig(call: PluginCall) = run(call) {
        JSObject(agent.configs.catalog().toString())
    }
    @PluginMethod fun defaultPhoneModel(call: PluginCall) = run(call) {
        agent.configs.makeDefault(call.getString("revision").orEmpty())
        JSObject(agent.configs.catalog().toString())
    }
    @PluginMethod fun agentSelectModel(call: PluginCall) = run(call) {
        agent.selectModel(call.getString("conversationId").orEmpty(), call.getString("revision").orEmpty())
    }
    @PluginMethod fun configureModel(call: PluginCall) = trusted({
        val admitted = generation.get()
        val activeRepo = currentRepository
        if (activeRepo == null || call.getString("libraryId") != activeRepo.libraryId || call.getLong("pageGeneration") != admitted) {
            call.reject("STALE_CONTEXT")
        } else if (!modelDialogOpen.compareAndSet(false, true)) call.reject("MODEL_DIALOG_OPEN")
        else libraryExecutor.execute {
            try {
                check(generation.get() == admitted) { "STALE_CONTEXT" }
                ModelConfigDialog.show(activity, PhoneAgent.get(context, activeRepo).configs, libraryExecutor,
                    call.getString("revision"), call.getBoolean("add") == true) {
                    modelDialogOpen.set(false)
                    libraryExecutor.execute {
                        if (generation.get() != admitted) call.reject("STALE_CONTEXT")
                        else call.resolve(JSObject().put("closed", true))
                    }
                }
            } catch (_: Exception) {
                modelDialogOpen.set(false); call.reject("MODEL_CONFIG_UNAVAILABLE")
            }
        }
    }, call)
    @PluginMethod fun nodeScan(call: PluginCall) = trusted({
        val intent = com.journeyapps.barcodescanner.ScanOptions().setDesiredBarcodeFormats("QR_CODE")
            .setPrompt("扫描服务电脑上的拾文配对码").setBeepEnabled(false).createScanIntent(activity)
        startActivityForResult(call, intent, "nodeScanResult")
    }, call)
    @ActivityCallback private fun nodeScanResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val contents = com.journeyapps.barcodescanner.ScanIntentResult.parseActivityResult(result.resultCode, result.data).contents
        if (contents == null) { call.resolve(JSObject().put("cancelled", true)); return }
        networkExecutor.execute {
            try {
                val id = io.github.wyf929597870.shiwen.network.NodePairing.pair(nodeSettings, contents, call.getString("id"))
                call.resolve(JSObject().put("id", id))
            } catch (error: Exception) { call.reject(error.message?.takeIf { it.matches(Regex("[A-Z_]+")) } ?: "PAIRING_FAILED") }
        }
    }
    @PluginMethod fun nodeList(call: PluginCall) = run(call) { JSObject(nodeSettings.list().put("discovered", io.github.wyf929597870.shiwen.network.NodeReachability.discoveredNodes()).toString()) }
    @PluginMethod fun nodeSelect(call: PluginCall) = run(call) {
        nodeSettings.select(call.getString("id")); refreshSelectedProfile(); JSObject(nodeSettings.list().toString())
    }
    @PluginMethod fun nodeRemove(call: PluginCall) = run(call) {
        nodeSettings.remove(call.getString("id") ?: ""); JSObject(nodeSettings.list().toString())
    }
    @PluginMethod fun nodeProfileRefresh(call: PluginCall) = run(call, network = true) {
        val nodeId = call.getString("id") ?: error("NODE_ID_REQUIRED")
        NodeConnection(nodeSettings).refresh(nodeId)
        JSObject(nodeSettings.list().toString())
    }
    @PluginMethod fun nodeCheck(call: PluginCall) = run(call, network = true) {
        val nodeId = call.getString("id") ?: error("NODE_ID_REQUIRED")
        NodeConnection(nodeSettings).refresh(nodeId)
        val result = nodeSettings.list().put("connected", true)
        try { result.put("sync", syncCoordinator.connect(nodeId)) }
        catch (error: Exception) { result.put("syncError", error.message?.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{0,63}")) } ?: "SYNC_START_FAILED") }
        JSObject(result.toString())
    }
    @PluginMethod fun nodeAgentState(call: PluginCall) = run(call, network = true) {
        JSObject(nodeAgentActions.state(call.getString("id") ?: error("NODE_ID_REQUIRED")).toString())
    }
    @PluginMethod fun nodeAgentDocumentSave(call: PluginCall) = run(call, network = true) {
        JSObject(nodeAgentActions.saveDocument(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("name") ?: "", call.getString("body") ?: "", call.getInt("revision") ?: -1).toString())
    }
    @PluginMethod fun nodeMemorySave(call: PluginCall) = run(call, network = true) {
        JSObject(nodeAgentActions.saveMemory(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("memoryId"), call.getString("body") ?: "", call.getString("category") ?: "",
            call.getInt("revision")).toString())
    }
    @PluginMethod fun nodeMemoryDecide(call: PluginCall) = run(call, network = true) {
        JSObject(nodeAgentActions.decideMemory(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("memoryId") ?: "", call.getInt("revision") ?: -1,
            call.getBoolean("accept") ?: error("INVALID_MEMORY_DECISION")).toString())
    }
    @PluginMethod fun nodeMemoryDelete(call: PluginCall) = run(call, network = true) {
        JSObject(nodeAgentActions.deleteMemory(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("memoryId") ?: "", call.getInt("revision") ?: -1).toString())
    }
    @PluginMethod fun agentRecordProposals(call: PluginCall) = run(call) {
        JSObject().put("items",AgentRecordActions(repository).list(call.getString("conversationId") ?: error("CONVERSATION_REQUIRED")))
    }
    @PluginMethod fun agentRecordDecide(call: PluginCall) = run(call) {
        JSObject(AgentRecordActions(repository).decide(call.getString("id") ?: error("PROPOSAL_REQUIRED"),
            call.getString("conversationId") ?: error("CONVERSATION_REQUIRED"),
            call.getBoolean("accept") ?: error("DECISION_REQUIRED")).toString())
    }
    @PluginMethod fun localProfileRead(call: PluginCall) = run(call) {
        JSObject(LocalAgentProfileStore(repository).read().toString())
    }
    @PluginMethod fun localProfileSave(call: PluginCall) = run(call) {
        JSObject(LocalAgentProfileStore(repository).save(call.getLong("expectedRevision") ?: error("REVISION_REQUIRED"),
            call.getString("identity") ?: "",call.getString("soul") ?: "",call.getString("user") ?: "").toString())
    }
    @PluginMethod fun localMemoryDecide(call: PluginCall) = run(call) {
        JSObject(LocalAgentProfileStore(repository).memory(call.getLong("expectedRevision") ?: error("REVISION_REQUIRED"),
            call.getString("id"),call.getString("body"),call.getString("action") ?: error("ACTION_REQUIRED")).toString())
    }
    @PluginMethod fun configureServerSecret(call: PluginCall) = trusted({
        if (!externalDialogOpen.compareAndSet(false, true)) call.reject("SECRET_DIALOG_OPEN")
        else try {
            val id = call.getString("id") ?: error("NODE_ID_REQUIRED")
            val configRevision = call.getString("configRevision") ?: error("NODE_REVISION_REQUIRED")
            val namespace = call.getString("ns") ?: error("INVALID_SECRET_FIELD")
            val path = call.getArray("path") ?: error("INVALID_SECRET_FIELD")
            val revision = call.getLong("expectedRevision") ?: error("INVALID_REVISION")
            io.github.wyf929597870.shiwen.network.ServerSecretDialog.show(activity,
                io.github.wyf929597870.shiwen.network.ServerSecretSettings(nodeSettings), networkExecutor,
                id, configRevision, namespace, path, revision, call.getString("language") == "en") { result ->
                externalDialogOpen.set(false); call.resolve(JSObject(result.toString()))
            }
        } catch (_: Exception) { externalDialogOpen.set(false); call.reject("SECRET_DIALOG_UNAVAILABLE") }
    }, call)
    @PluginMethod fun nodeManagement(call: PluginCall) = run(call, network = true) {
        JSObject(nodeManagementActions.manage(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("action") ?: error("NODE_MANAGEMENT_ACTION_REQUIRED"),
            call.getObject("args") ?: JSObject(), call.getString("configRevision") ?: error("NODE_CONFIG_REVISION_REQUIRED")).toString())
    }
    @PluginMethod fun nodeSessions(call: PluginCall) = run(call, network = true) {
        val nodeId = call.getString("id") ?: error("NODE_ID_REQUIRED")
        val action = call.getString("action") ?: error("NODE_SESSION_ACTION_REQUIRED")
        val args = call.getObject("args") ?: JSObject()
        JSObject(NodeConnection(nodeSettings).mobileSessions(nodeId, action, args,
            call.getString("configRevision") ?: error("NODE_CONFIG_REVISION_REQUIRED")).toString())
    }
    @PluginMethod fun nodeSessionDraftRead(call: PluginCall) = run(call) {
        val nodeId = call.getString("id") ?: error("NODE_ID_REQUIRED")
        val revision = call.getString("configRevision") ?: error("NODE_CONFIG_REVISION_REQUIRED")
        check(nodeSettings.get(nodeId).getString("configRevision") == revision) { "NODE_CHANGED" }
        nodeSessionDrafts.read(nodeId, revision, call.getString("sessionId") ?: error("NODE_SESSION_ID_REQUIRED"))
            .let { JSObject(it.toString()) }
    }
    @PluginMethod fun nodeSessionDraftSave(call: PluginCall) = run(call) {
        val nodeId = call.getString("id") ?: error("NODE_ID_REQUIRED")
        val revision = call.getString("configRevision") ?: error("NODE_CONFIG_REVISION_REQUIRED")
        check(nodeSettings.get(nodeId).getString("configRevision") == revision) { "NODE_CHANGED" }
        val draft = call.getObject("draft") ?: error("NODE_DRAFT_REQUIRED")
        nodeSessionDrafts.save(nodeId, revision, call.getString("sessionId") ?: error("NODE_SESSION_ID_REQUIRED"), draft)
            .let { JSObject(it.toString()) }
    }
    @PluginMethod fun nodeExternalStatus(call: PluginCall) = run(call, network = true) {
        JSObject(nodeManagementActions.externalStatus(call.getString("id") ?: error("NODE_ID_REQUIRED")).toString())
    }
    @PluginMethod fun nodeExternalRevoke(call: PluginCall) = run(call, network = true) {
        JSObject(nodeManagementActions.revokeExternalClient(call.getString("id") ?: error("NODE_ID_REQUIRED"),
            call.getString("clientId") ?: error("INVALID_EXTERNAL_CLIENT_ID")).toString())
    }
    @PluginMethod fun configureExternalClient(call: PluginCall) = trusted({
        val admitted = generation.get()
        val activeRepo = currentRepository
        if (activeRepo == null || call.getString("libraryId") != activeRepo.libraryId || call.getLong("pageGeneration") != admitted) {
            call.reject("STALE_CONTEXT")
        } else if (!externalDialogOpen.compareAndSet(false, true)) call.reject("EXTERNAL_DIALOG_OPEN")
        else java.util.concurrent.ForkJoinPool.commonPool().execute {
            try {
                check(generation.get() == admitted) { "STALE_CONTEXT" }
                val id = call.getString("id")?.takeIf { it.isNotBlank() } ?: error("NODE_ID_REQUIRED")
                val name = call.getString("name") ?: error("INVALID_EXTERNAL_CLIENT_NAME")
                val values = call.getArray("scopes") ?: error("INVALID_EXTERNAL_SCOPES")
                val scopes = (0 until values.length()).map { index -> values.getString(index) }
                val issued = nodeManagementActions.createExternalClientForNativeDialog(id, name, scopes)
                activity.runOnUiThread {
                    try {
                        ExternalClientTokenDialog.show(activity, issued) { displayed ->
                            externalDialogOpen.set(false)
                            val safe = nodeManagementActions.externalClientMetadata(issued)
                                .put("credentialDisplayed", displayed)
                            call.resolve(JSObject(safe.toString()))
                        }
                    } catch (_: Exception) {
                        externalDialogOpen.set(false)
                        // The server confirmed creation, so never reject in a way that invites a duplicate POST.
                        val safe = nodeManagementActions.externalClientMetadata(issued)
                            .put("credentialDisplayed", false)
                        call.resolve(JSObject(safe.toString()))
                    }
                }
            } catch (error: Exception) {
                externalDialogOpen.set(false)
                call.reject(error.message?.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{0,63}")) } ?: "NODE_MANAGEMENT_FAILED")
            }
        }
    }, call)
    @PluginMethod fun configureNode(call: PluginCall) = trusted({
        val admitted = generation.get()
        val activeRepo = currentRepository
        if (activeRepo == null || call.getString("libraryId") != activeRepo.libraryId || call.getLong("pageGeneration") != admitted) call.reject("STALE_CONTEXT")
        else if (!modelDialogOpen.compareAndSet(false, true)) call.reject("SETTINGS_DIALOG_OPEN")
        else java.util.concurrent.ForkJoinPool.commonPool().execute {
            try {
                check(generation.get() == admitted) { "STALE_CONTEXT" }
                NodeSettingsDialog.show(activity, nodeSettings, call.getString("id"), java.util.concurrent.ForkJoinPool.commonPool()) { connectedNodeId ->
                    modelDialogOpen.set(false)
                    if (connectedNodeId == null) {
                        if (generation.get() == admitted && currentRepository === activeRepo) call.resolve(JSObject().put("closed", true))
                        else call.reject("STALE_CONTEXT")
                    } else networkExecutor.execute {
                        try {
                            check(generation.get() == admitted && currentRepository === activeRepo) { "STALE_CONTEXT" }
                            val sync = syncCoordinator.connect(connectedNodeId)
                            activity.runOnUiThread {
                                if (generation.get() == admitted && currentRepository === activeRepo)
                                    call.resolve(JSObject().put("closed", true).put("connected", true).put("sync", JSObject(sync.toString())))
                                else call.reject("STALE_CONTEXT")
                            }
                        } catch (error: Exception) {
                            val code = error.message?.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{0,63}")) } ?: "SYNC_START_FAILED"
                            activity.runOnUiThread {
                                if (generation.get() == admitted && currentRepository === activeRepo)
                                    call.resolve(JSObject().put("closed", true).put("connected", true).put("syncError", code))
                                else call.reject("STALE_CONTEXT")
                            }
                        }
                    }
                }
            } catch (_: Exception) { modelDialogOpen.set(false); call.reject("NODE_SETTINGS_UNAVAILABLE") }
        }
    }, call)
    private fun conversation(call: PluginCall): String =
        call.getString("conversationId")?.takeIf { it.isNotBlank() && it.length <= 128 } ?: error("MISSING_CONVERSATION")
    @PluginMethod fun agentConversations(call: PluginCall) = run(call) { agent.conversations() }
    @PluginMethod fun agentCreateConversation(call: PluginCall) = run(call) {
        agent.createConversation(call.getString("id") ?: "")
    }
    @PluginMethod fun agentSelectConversation(call: PluginCall) = run(call) {
        agent.selectConversation(call.getString("id") ?: "")
    }
    @PluginMethod fun agentDeleteConversation(call: PluginCall) = run(call) {
        agent.deleteConversation(call.getString("id") ?: "")
    }
    @PluginMethod fun agentRecent(call: PluginCall) = run(call) {
        val offset = call.getInt("offset") ?: 0
        require(offset >= 0)
        agent.recent(conversation(call), offset)
    }
    @PluginMethod fun agentStatus(call: PluginCall) = run(call) { agent.status(call.getString("id") ?: "", conversation(call)) }
    @PluginMethod fun agentSend(call: PluginCall) = run(call) {
        agent.send(call.getString("id") ?: "", call.getString("input") ?: "",
            call.getBoolean("saveOriginal") == true, call.getString("kind") ?: "idea", call.getString("revision") ?: "", conversation(call))
    }
    @PluginMethod fun agentReadDraft(call: PluginCall) = run(call) { agent.readDraft(conversation(call)) }
    @PluginMethod fun agentSaveDraft(call: PluginCall) = run(call) {
        agent.saveDraft(call.getString("id") ?: "", call.getString("input") ?: "",
            call.getBoolean("saveOriginal") == true, call.getString("kind") ?: "idea", generationArg(call), conversation(call))
    }
    @PluginMethod fun agentAcknowledge(call: PluginCall) = run(call) {
        agent.acknowledge(call.getString("id") ?: "", generationArg(call), conversation(call))
    }
    @PluginMethod fun agentCancel(call: PluginCall) = run(call) { agent.cancel(call.getString("id") ?: "", conversation(call)) }

    // Recovery is deliberately exposed as fixed operations. The web page never chooses a
    // server method or supplies arbitrary RPC data; the coordinator enforces the node fence.
    private fun recoveryConfigRevision(call: PluginCall): String = call.data.opt("configRevision")
        ?.toString()?.takeIf { it.isNotBlank() && it != "null" } ?: error("NODE_CONFIG_REVISION_REQUIRED")
    @PluginMethod fun recoveryInspect(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.inspect(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call)).toString())
    }
    @PluginMethod fun recoveryStart(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.start(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("mode") ?: error("RECOVERY_MODE_REQUIRED"),
            call.getObject("expectedTarget") ?: error("RECOVERY_TARGET_REQUIRED")).toString())
    }
    @PluginMethod fun mergeCancel(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.cancelMerge(repository.libraryId, call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call), call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED")).toString())
    }
    @PluginMethod fun recoveryProgress(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.progress(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED")).toString())
    }
    @PluginMethod fun recoveryCandidates(call: PluginCall) = run(call, network = true) {
        val cursor = call.getString("cursor")?.toIntOrNull() ?: call.getInt("cursor") ?: 0
        val limit = call.getInt("limit") ?: 20
        JSObject(recoveryCoordinator.candidates(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED"), cursor, limit).toString())
    }
    @PluginMethod fun recoveryBranchRead(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.branchRead(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED"),
            call.getString("branchId") ?: error("RECOVERY_BRANCH_REQUIRED")).toString())
    }
    @PluginMethod fun recoveryDecide(call: PluginCall) = run(call, network = true) {
        val rawHead = call.data.opt("expectedTargetHead")
        val expectedHead = if (rawHead == null || rawHead == JSONObject.NULL) null
            else call.getObject("expectedTargetHead") ?: error("RECOVERY_TARGET_HEAD_INVALID")
        JSObject(recoveryCoordinator.decide(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED"),
            call.getString("branchId") ?: error("RECOVERY_BRANCH_REQUIRED"),
            call.getString("resolution") ?: error("RECOVERY_RESOLUTION_REQUIRED"),
            expectedHead).toString())
    }
    @PluginMethod fun recoveryComplete(call: PluginCall) = run(call, network = true) {
        JSObject(recoveryCoordinator.complete(repository.libraryId,
            call.getString("nodeId") ?: error("NODE_ID_REQUIRED"),
            recoveryConfigRevision(call),
            call.getString("taskId") ?: error("RECOVERY_TASK_REQUIRED")).toString())
    }

    private fun json(row: LibraryRecord, full: Boolean): JSObject {
        val displayState = if (repository.dao.hasOpenConflict(row.id)) "conflict" else row.syncState
        return JSObject().put("id", row.id)
        .put("title", row.title).put("kind", row.kind).put("createdAt", row.createdAt)
        .put("origin", row.origin).put("contentDay", row.contentDay ?: JSONObject.NULL)
        .put("processing", row.processing).put("revision", row.revision).put("syncState", displayState)
        .put("state", displayState).put("updatedAt", row.updatedAt).put("deleted", row.deleted)
        .put("stage", row.stage ?: JSONObject.NULL).put("dateBasis", row.dateBasis)
        .apply { row.annotationOfJson?.let { put("annotationOf", JSONObject(it)) } }
        .apply { if (full) {
            put("markdown", row.markdown).put("url", row.url ?: JSONObject.NULL).put("annotation", row.annotation ?: JSONObject.NULL)
            put("sourceIds", JSArray(row.sourceIdsJson)).put("sources", JSArray(row.sourcesJson))
            put("attachmentDescriptors", attachmentDescriptors(row))
            put("versionId", row.versionId).put("changeId", row.changeId).put("serverRevision", row.serverRevision ?: JSONObject.NULL)
        } }
    }
    private fun attachmentDescriptors(row: LibraryRecord): JSArray {
        val rows = repository.dao.allAttachments().associateBy { it.id }
        val source = org.json.JSONArray(row.attachmentDescriptorsJson)
        return JSArray((0 until source.length()).map { index ->
            val descriptor = JSONObject(source.getJSONObject(index).toString())
            val local = rows[descriptor.optString("id")]
            descriptor.put("available", local?.downloaded == true).put("synced", local?.uploaded == true)
        })
    }
    private fun stagedAttachments(call: PluginCall, record: JSONObject): List<io.github.wyf929597870.shiwen.library.StagedLibraryAttachment> {
        val ids = call.data.optJSONArray("stagedAttachmentIds") ?: org.json.JSONArray()
        require(ids.length() <= 10) { "TOO_MANY_IMAGES_SELECTED" }
        val descriptors = record.optJSONArray("attachmentDescriptors") ?: org.json.JSONArray()
        val byId = (0 until descriptors.length()).associate { index ->
            val descriptor = descriptors.getJSONObject(index)
            descriptor.getString("id") to descriptor.getString("name")
        }
        require(byId.size == descriptors.length()) { "ATTACHMENT_DESCRIPTOR_DUPLICATE" }
        val store = io.github.wyf929597870.shiwen.library.LibraryAttachmentDraftStore(context, repository.libraryId)
        val seen = mutableSetOf<String>()
        return (0 until ids.length()).map { index ->
            val id = ids.getString(index)
            require(seen.add(id)) { "ATTACHMENT_STAGE_DUPLICATE" }
            val name = byId[id] ?: error("ATTACHMENT_DESCRIPTOR_MISSING")
            store.read(id, name)
        }
    }
}
