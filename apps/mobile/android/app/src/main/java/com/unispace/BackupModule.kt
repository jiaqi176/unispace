package com.unispace

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.pm.ServiceInfo
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.io.ByteArrayOutputStream
import java.net.ProtocolException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class BackupPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(BackupModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class BackupModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "UnispaceBackup"
    private val worker = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private val emit = Runnable { context.emitDeviceEvent("unispaceMediaChanged", null) }
    private val observer = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean) {
            handler.removeCallbacks(emit)
            handler.postDelayed(emit, 800)
        }
    }
    private var observing = false
    @ReactMethod fun addListener(name: String) {
        if (name != "unispaceMediaChanged" || observing) return
        for (collection in collections()) context.contentResolver.registerContentObserver(collection, true, observer)
        observing = true
    }
    @ReactMethod fun removeListeners(count: Int) {
        if (!observing) return
        context.contentResolver.unregisterContentObserver(observer)
        handler.removeCallbacks(emit)
        observing = false
    }
    override fun invalidate() {
        removeListeners(1)
        worker.shutdownNow()
        super.invalidate()
    }
    @ReactMethod fun albums(videos: Boolean, promise: Promise) {
        val signal = CancellationSignal()
        val timeout = Runnable {
            promise.reject("MEDIA_TIMEOUT", "读取相簿超时，请重试。")
            Thread { signal.cancel() }.start()
        }
        handler.postDelayed(timeout, 20_000)
        worker.execute {
            try {
                val access = mediaAccess(context, videos)
                if (access == MediaAccess.NONE) throw MediaReadError("请允许读取手机相簿后重试。")
                val items = linkedMapOf<String, AlbumSummary>()
                media(context, videos, signal) { asset ->
                    val item = items.getOrPut(asset.album) { AlbumSummary(asset.albumName, asset.uri) }
                    item.count++
                }
                val albums = items.map { (id, item) ->
                    JSONObject().put("id", id).put("name", item.name).put("count", item.count)
                        .put("cover", item.cover.toString())
                }
                promise.resolve(JSONObject().put("items", JSONArray(albums))
                    .put("partial", access == MediaAccess.PARTIAL).toString())
            } catch (e: Exception) {
                promise.reject("MEDIA", (e as? MediaReadError)?.message ?: "无法读取相簿，请重试。", e)
            } finally {
                handler.removeCallbacks(timeout)
            }
        }
    }
    @ReactMethod fun assets(album: String, promise: Promise) {
        val signal = CancellationSignal()
        val timeout = Runnable {
            promise.reject("MEDIA_TIMEOUT", "读取相册超时，请重试。")
            Thread { signal.cancel() }.start()
        }
        handler.postDelayed(timeout, 20_000)
        worker.execute {
            try {
                val access = mediaAccess(context, true)
                if (access == MediaAccess.NONE) throw MediaReadError("请允许读取手机相册后重试。")
                val items = JSONArray()
                val fingerprints = context.getSharedPreferences("backup_fingerprints", Context.MODE_PRIVATE)
                val deviceScope = android.provider.Settings.Secure.getString(context.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
                media(context, true, signal) { asset ->
                    if (album.isNotEmpty() && asset.album != album) return@media
                    items.put(JSONObject()
                        .put("id", asset.id)
                        .put("uri", asset.uri.toString())
                        .put("name", asset.name)
                        .put("size", asset.size)
                        .put("taken", asset.date)
                        .put("added", asset.added)
                        .put("width", asset.width)
                        .put("height", asset.height)
                        .put("duration", asset.duration)
                        .put("backupHash", fingerprints.getString(asset.id, null)
                            ?.takeIf { it.startsWith("${fingerprintInput(deviceScope, asset)};") }?.substringAfterLast(';'))
                        .put("video", asset.id.startsWith("1:")))
                }
                promise.resolve(JSONObject().put("items", items)
                    .put("partial", access == MediaAccess.PARTIAL).toString())
            } catch (e: Exception) {
                promise.reject("MEDIA", (e as? MediaReadError)?.message ?: "无法读取相册，请重试。", e)
            } finally {
                handler.removeCallbacks(timeout)
            }
        }
    }
    @ReactMethod fun assetCover(raw: String, promise: Promise) {
        worker.execute {
            val uri = android.net.Uri.parse(raw)
            val valid = uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY &&
                uri.pathSegments.size == 4 && uri.pathSegments[1] in setOf("images", "video") &&
                uri.pathSegments[2] == "media" && uri.lastPathSegment?.toLongOrNull() != null
            if (!valid) { promise.resolve(null); return@execute }
            val cover = runCatching {
                val bitmap = context.contentResolver.loadThumbnail(uri, android.util.Size(256, 256), null)
                try {
                    val output = ByteArrayOutputStream()
                    check(bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, output))
                    "data:image/jpeg;base64," + android.util.Base64.encodeToString(output.toByteArray(), android.util.Base64.NO_WRAP)
                } finally { bitmap.recycle() }
            }.getOrNull()
            promise.resolve(cover)
        }
    }
    @ReactMethod fun albumCover(raw: String, promise: Promise) {
        worker.execute {
            val uri = android.net.Uri.parse(raw)
            val valid = uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY &&
                uri.pathSegments.size == 4 && uri.pathSegments[1] in setOf("images", "video") &&
                uri.pathSegments[2] == "media" && uri.lastPathSegment?.toLongOrNull() != null
            if (!valid) { promise.resolve(null); return@execute }
            val cover = runCatching {
                val bitmap = context.contentResolver.loadThumbnail(uri, android.util.Size(96, 96), null)
                try {
                    val output = ByteArrayOutputStream()
                    check(bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 78, output))
                    "data:image/jpeg;base64," + android.util.Base64.encodeToString(output.toByteArray(), android.util.Base64.NO_WRAP)
                } finally { bitmap.recycle() }
            }.getOrNull()
            promise.resolve(cover)
        }
    }
    @ReactMethod fun state(raw: String, promise: Promise) {
        try {
            val key = Connection(raw).key
            promise.resolve(BackupService.state.takeIf { it.key == key }?.json ?: "{}")
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
    @ReactMethod fun start(raw: String, task: String, promise: Promise) = startJob(raw, listOf(task), promise)
    @ReactMethod fun startMany(raw: String, tasks: String, promise: Promise) {
        try {
            val list = JSONArray(tasks)
            startJob(raw, (0 until list.length()).map(list::getString), promise)
        } catch (e: Exception) { promise.reject("BACKUP", "无法启动备份。", e) }
    }
    private fun startJob(raw: String, ids: List<String>, promise: Promise) {
        try {
            check(ids.isNotEmpty()) { "没有可执行的备份任务。" }
            val host = Connection(raw)
            handler.post {
                try {
                    val job = BackupService.begin(host, ids)
                    try {
                        context.startForegroundService(Intent(context, BackupService::class.java).putExtra("job", job.id))
                        // Android may accept the start request without reaching onStartCommand.
                        handler.postDelayed({ BackupService.expireStart(job) }, 15_000)
                    } catch (e: Exception) {
                        BackupService.finish(job, "error", "无法启动备份，请重试。", "starting")
                        throw IOException("无法启动备份，请重试。", e)
                    }
                    promise.resolve(null)
                } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
            }
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
    @ReactMethod fun pause(raw: String, promise: Promise) {
        try {
            val key = Connection(raw).key
            handler.post { BackupService.pause(key); promise.resolve(null) }
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
}

internal data class Snapshot(val key: String, val json: String)

class BackupService : Service() {
    companion object {
        @Volatile internal var state = Snapshot("", "{}")
            private set
        @Volatile private var current: BackupJob? = null
        @Synchronized internal fun begin(host: Connection, ids: List<String>): BackupJob {
            check(current == null) { "已有一项备份在运行。" }
            return BackupJob(host, ids).also {
                current = it
                publish(it, JSONObject().put("task", ids.first()).put("status", "scanning").put("phase", "starting"))
            }
        }
        @Synchronized internal fun publish(job: BackupJob, value: JSONObject) {
            if (current === job) state = Snapshot(job.host.key, value.toString())
        }
        @Synchronized internal fun finish(job: BackupJob, status: String, message: String, phase: String) {
            if (current !== job) return
            publish(job, JSONObject(state.json).put("status", status).put("message", message).put("phase", phase))
            current = null
        }
        @Synchronized internal fun expireStart(job: BackupJob) {
            if (current === job && job.stop == null) finish(job, "error", "备份启动超时，请重试。", "starting")
        }
        @Synchronized internal fun pause(key: String) {
            current?.takeIf { it.host.key == key }?.let { job ->
                val stop = job.stop
                if (stop == null) finish(job, "waiting", "已暂停", "paused") else stop()
            }
        }
        private const val CHANNEL = "album_backup"
        private const val NOTIFICATION = 2051
        private const val STALL_MS = 60_000L
    }
    private val handler = Handler(Looper.getMainLooper())
    private var worker: Thread? = null
    private var job: BackupJob? = null
    private var lastStartId = 0
    private val watchdog = object : Runnable {
        override fun run() {
            val active = job ?: return
            if (SystemClock.elapsedRealtime() - active.lastProgress >= STALL_MS) {
                stopJob(active, "error", "备份长时间没有进展，请重试。", active.phase)
            } else handler.postDelayed(this, 2_000)
        }
    }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        val active = current?.takeIf { it.id == intent?.getStringExtra("job") }
        if (active == null) {
            if (job == null) {
                // A paused start can arrive late. Satisfy Android's foreground request before stopping.
                if (intent != null) runCatching { enterForeground("备份已中断") }
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }
            return START_NOT_STICKY
        }
        if (job === active) return START_NOT_STICKY
        try {
            enterForeground("正在启动备份")
        } catch (e: Exception) {
            finish(active, "error", "系统未能启动备份，请打开应用后重试。", "starting")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        job = active
        active.stop = { if (job === active) stopJob(active, "waiting", "已暂停", "paused") }
        handler.removeCallbacks(watchdog)
        handler.postDelayed(watchdog, 2_000)
        worker = Thread({
            try {
                for (id in active.ids) {
                    active.check()
                    val status = Runner(this, active, id).run()
                    if (status == "waiting" || status == "error") break
                }
            } catch (_: Waiting) {
                // The stop request has already updated the state.
            } finally {
                handler.post {
                    if (job === active) {
                        handler.removeCallbacks(watchdog)
                        val terminal = JSONObject(state.json)
                        val status = terminal.optString("status")
                        if (status in setOf("scanning", "running")) {
                            finish(active, "error", "备份已中断，可以重试。", active.phase)
                        } else finish(active, status, terminal.optString("message"), active.phase)
                        job = null
                        worker = null
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf(lastStartId)
                    }
                }
            }
        }, "album-backup").also { it.start() }
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) {
        job?.let { stopJob(it, "error", "系统已结束本次后台备份，请打开应用后重试。", it.phase) }
    }
    override fun onDestroy() {
        handler.removeCallbacks(watchdog)
        job?.let {
            it.cancel()
            finish(it, "error", "备份已中断，可以重试。", it.phase)
        }
        job = null
        worker?.interrupt()
        worker = null
        super.onDestroy()
    }
    private fun stopJob(active: BackupJob, status: String, message: String, phase: String) {
        handler.removeCallbacks(watchdog)
        finish(active, status, message, phase)
        active.cancel()
        job = null
        worker?.interrupt()
        worker = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(lastStartId)
    }
    private fun enterForeground(message: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "相册备份", NotificationManager.IMPORTANCE_LOW))
        startForeground(NOTIFICATION, notification(message, 0, 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    }
    internal fun progress(active: BackupJob, done: Int, total: Int) {
        handler.post {
            if (job === active) getSystemService(NotificationManager::class.java)
                .notify(NOTIFICATION, notification("已处理 $done / $total 项", done, total))
        }
    }
    private fun notification(text: String, done: Int, total: Int): Notification {
        val open = android.app.PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), android.app.PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setContentTitle("UniSpace 相册备份").setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setOngoing(true).setOnlyAlertOnce(true)
            .setProgress(total, done, total == 0).setContentIntent(open).build()
    }
}

internal class BackupJob(val host: Connection, val ids: List<String>) {
    val id = java.util.UUID.randomUUID().toString()
    val signal = CancellationSignal()
    @Volatile var lastProgress = SystemClock.elapsedRealtime()
        private set
    @Volatile var phase = "starting"
        private set
    @Volatile var stop: (() -> Unit)? = null
    @Volatile private var cancelled = false

    fun check() {
        if (cancelled || Thread.currentThread().isInterrupted) throw Waiting("已暂停")
    }
    fun touch(stage: String = phase) {
        check()
        phase = stage
        lastProgress = SystemClock.elapsedRealtime()
    }
    fun cancel() {
        cancelled = true
        host.cancel()
        // Cancellation can reach the provider synchronously. Keep it off the UI thread.
        Thread { signal.cancel() }.start()
    }
}

internal class Connection(raw: String) {
    private val session = JSONObject(raw)
    private val computer = session.getJSONObject("computer")
    private val host = computer.getString("host")
    private val port = computer.getInt("port")
    val key = "${computer.getString("id")}:${session.getString("username")}:${session.getString("token")}"
    private val endpoint = "http://$host:$port/api/v1"
    private val token = session.getString("token")
    private val json = "application/json".toMediaType()
    private val binary = "application/octet-stream".toMediaType()
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(5, TimeUnit.SECONDS).callTimeout(40, TimeUnit.SECONDS).build()
    private val callLock = Any()
    private var inFlight: Call? = null
    private var cancelled = false
    init {
        val octets = host.split('.').map { it.toIntOrNull() ?: -1 }
        require(octets.size == 4 && octets.all { it in 0..255 } && port in 1..65535)
        require(octets[0] == 10 || octets[0] == 172 && octets[1] in 16..31 || octets[0] == 192 && octets[1] == 168)
    }
    fun verify() {
        if (call("/system/info", authenticated = false).getString("serverId") != computer.getString("id")) {
            throw ProtocolException("电脑身份已改变，请重新连接。")
        }
    }
    fun cancel() {
        val call = synchronized(callLock) {
            cancelled = true
            inFlight
        }
        call?.cancel()
    }
    fun call(path: String, body: JSONObject? = null, authenticated: Boolean = true): JSONObject =
        execute(path, body?.toString()?.toRequestBody(json), authenticated, false)
    fun chunk(id: String, offset: Long, buffer: ByteArray, length: Int) {
        execute("/upload/$id/chunk?offset=$offset", buffer.toRequestBody(binary, 0, length), true, true)
    }
    private fun execute(path: String, body: RequestBody?, authenticated: Boolean, put: Boolean): JSONObject {
        val request = Request.Builder().url(endpoint + path)
        if (authenticated) request.header("Authorization", "Bearer $token")
        if (body != null) request.method(if (put) "PUT" else "POST", body)
        val call = synchronized(callLock) {
            if (cancelled) throw Waiting("已暂停")
            client.newCall(request.build()).also { inFlight = it }
        }
        try {
            call.execute().use { response ->
                val text = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val error = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                    throw HostError(response.code, error?.optString("code").orEmpty(), error?.optString("message") ?: "电脑返回 ${response.code}。")
                }
                return JSONObject(text)
            }
        } finally {
            synchronized(callLock) { if (inFlight === call) inFlight = null }
        }
    }
}

private class HostError(val status: Int, val code: String, message: String) : IOException(message)
private class Waiting(message: String) : IOException(message)
private class MediaReadError(message: String) : IOException(message)
private data class AlbumSummary(val name: String, val cover: android.net.Uri, var count: Int = 0)
private data class Media(val id: String, val uri: android.net.Uri, val name: String, val size: Long,
                         val date: Long, val added: Long, val width: Int, val height: Int, val duration: Long, val album: String, val albumName: String)
private fun fingerprintInput(deviceScope: String?, asset: Media): String =
    "$deviceScope:${asset.id}|${asset.date}|${asset.width}|${asset.height}|${asset.size}"
private fun collections() = listOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
private enum class MediaAccess { FULL, PARTIAL, NONE }
private fun mediaAccess(context: Context, videos: Boolean): MediaAccess = when {
    permission(context, false) && (!videos || permission(context, true)) -> MediaAccess.FULL
    Build.VERSION.SDK_INT >= 34 && context.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED -> MediaAccess.PARTIAL
    else -> MediaAccess.NONE
}
private fun permission(context: Context, video: Boolean): Boolean {
    val read = if (Build.VERSION.SDK_INT < 33) Manifest.permission.READ_EXTERNAL_STORAGE
        else if (video) Manifest.permission.READ_MEDIA_VIDEO else Manifest.permission.READ_MEDIA_IMAGES
    return context.checkSelfPermission(read) == PackageManager.PERMISSION_GRANTED
}
private fun media(context: Context, videos: Boolean, signal: CancellationSignal, visit: (Media) -> Unit) {
    val columns = arrayOf("_id", "_display_name", "_size", "datetaken", "date_added", "width", "height", "duration", "bucket_id", "bucket_display_name", "volume_name")
    for ((index, collection) in collections().withIndex()) {
        if (index == 1 && !videos) continue
        signal.throwIfCanceled()
        val cursor = context.contentResolver.query(collection, columns, "is_pending=0", null, "_id DESC", signal)
            ?: throw MediaReadError("手机未能返回相簿内容，请重试。")
        cursor.use {
            while (cursor.moveToNext()) {
                signal.throwIfCanceled()
                val name = cursor.getString(1) ?: continue
                val added = cursor.getLong(4)
                val taken = cursor.getLong(3).takeIf { it > 0 } ?: added * 1000
                val bucket = "${cursor.getString(10)}:${cursor.getString(8)}"
                if (taken <= 0 || cursor.isNull(2)) continue
                val id = cursor.getLong(0)
                val volume = cursor.getString(10)
                val origin = if (volume == null) collection else if (index == 0) {
                    MediaStore.Images.Media.getContentUri(volume)
                } else MediaStore.Video.Media.getContentUri(volume)
                visit(Media("$index:$volume:$id", android.content.ContentUris.withAppendedId(origin, id),
                    name, cursor.getLong(2), taken, added, cursor.getInt(5), cursor.getInt(6), cursor.getLong(7), bucket, cursor.getString(9) ?: "其他"))
            }
        }
    }
}

private fun albumIds(config: JSONObject): Set<String>? {
    val albums = config.optJSONArray("albums")
    if (albums != null && albums.length() > 0) return (0 until albums.length()).map(albums::getString).toSet()
    return config.optString("album").takeUnless { it.isBlank() || it == "null" }?.let { setOf(it) }
}

private class Runner(private val service: BackupService, private val job: BackupJob, private val task: String) {
    private val host = job.host
    private var result = 0
    private var failed = 0
    private var total = 0
    private var totalKnown = false
    private var startedAt = 0L
    private var processed = 0
    private var partial = false
    private var terminal = "error"
    private val fingerprintBuffer = ByteArray(1024 * 1024)
    private val fingerprints = service.getSharedPreferences("backup_fingerprints", Context.MODE_PRIVATE)
    private val deviceScope = android.provider.Settings.Secure.getString(service.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
    private fun fingerprint(asset: Media): String {
        val input = fingerprintInput(deviceScope, asset)
        fingerprints.getString(asset.id, null)?.takeIf { it.startsWith("$input;") }?.let { return it.substringAfterLast(';') }
        // 轻量内容指纹：元数据 + 文件前 1 MiB 内容（不超过 1 MiB 的文件即完整内容），按资产缓存以支持增量去重。
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update(input.toByteArray())
        try {
            service.contentResolver.openFileDescriptor(asset.uri, "r", job.signal)?.let { descriptor ->
                android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { stream ->
                    var total = 0
                    while (total < fingerprintBuffer.size) {
                        job.check()
                        val read = stream.read(fingerprintBuffer, total, fingerprintBuffer.size - total)
                        if (read <= 0) break
                        total += read
                    }
                    digest.update(fingerprintBuffer, 0, total)
                }
            }
        } catch (e: IOException) {
            job.check()
            // Keep the previous metadata fallback for individual inaccessible originals.
        }
        job.check()
        val hash = digest.digest().joinToString("") { "%02x".format(it) }
        fingerprints.edit().putString(asset.id, "$input;$hash").apply()
        return hash
    }
    private fun snapshot(status: String, message: String = "") {
        terminal = status
        val elapsed = SystemClock.elapsedRealtime() - startedAt
        val eta = if (status == "running" && processed > 0) elapsed * (total - result - failed).coerceAtLeast(0) / processed / 1000 else 0
        val value = JSONObject().put("task", task).put("status", status).put("message", message)
            .put("phase", job.phase).put("done", result).put("failed", failed).put("eta", eta)
        if (totalKnown) value.put("total", total)
        BackupService.publish(job, value)
    }
    private fun conditions(config: JSONObject) {
        job.check()
        val access = mediaAccess(service, config.getBoolean("includeVideos"))
        if (access == MediaAccess.NONE) throw Waiting("等待相册权限")
        partial = access == MediaAccess.PARTIAL
    }
    fun run(): String {
        try {
            job.touch("connecting")
            snapshot("scanning")
            host.verify()
            val tasks = host.call("/backup/tasks")
            val list = tasks.getJSONArray("items")
            val settings = (0 until list.length()).map(list::getJSONObject).firstOrNull {
                it.getString("id") == task && it.getString("deviceId") == tasks.getString("deviceId")
            } ?: throw ProtocolException("找不到这项备份任务。")
            val config = settings.getJSONObject("config")
            if (!config.getBoolean("enabled")) throw Waiting("备份已关闭")
            conditions(config)
            val after = if (config.getBoolean("newOnly")) settings.getLong("startAt") else 0
            val selected = albumIds(config)
            val assets = mutableListOf<Media>()
            var visible = 0
            job.touch("reading")
            snapshot("scanning")
            media(service, config.getBoolean("includeVideos"), job.signal) { asset ->
                job.touch()
                if (selected == null || asset.album in selected) {
                    visible++
                    // MediaStore records date_added in seconds.
                    if (after == 0L || asset.added >= after / 1000) assets.add(asset)
                }
            }
            total = assets.size
            totalKnown = true
            if (total == 0) {
                snapshot("done", when {
                    partial -> "授权范围内没有符合条件的文件。"
                    visible == 0 && selected != null -> "所选相簿没有可备份的文件。"
                    visible == 0 -> "手机相簿没有可备份的文件。"
                    else -> "所选相簿有 $visible 个文件，但均早于任务创建时间。请在备份设置中选择「全部时间」后保存。"
                })
                return terminal
            }
            job.touch("checking")
            snapshot("scanning")
            val waiting = mutableListOf<Pair<Media, String>>()
            for (batch in assets.chunked(500)) {
                conditions(config)
                val fingerprints = batch.map { asset -> job.touch(); asset to fingerprint(asset) }
                job.touch()
                val check = host.call("/backup/check", JSONObject().put("taskId", task).put("hashes", JSONArray(fingerprints.map { it.second })))
                val missing = check.getJSONArray("missing")
                val hashes = (0 until missing.length()).map(missing::getString).toHashSet()
                waiting.addAll(fingerprints.filter { it.second in hashes })
                result += fingerprints.count { it.second !in hashes }
                snapshot("scanning")
            }
            startedAt = SystemClock.elapsedRealtime()
            job.touch("uploading")
            if (waiting.isNotEmpty()) snapshot("running")
            for ((asset, hash) in waiting) {
                job.touch()
                conditions(config)
                try {
                    upload(asset, hash, config)
                    result++
                } catch (error: HostError) {
                    if (error.status == 401 || error.status >= 500 || error.code in listOf("TRANSFER_PAUSED", "DEVICE_DISCONNECTED", "BACKUP_DISABLED")) throw error
                    recordFailure(hash)
                } catch (error: LocalMediaError) {
                    recordFailure(hash)
                }
                processed++
                snapshot("running")
                if (processed % 10 == 0 || processed == waiting.size) service.progress(job, result + failed, total)
            }
            snapshot(if (failed > 0) "failed" else "done", when {
                failed > 0 -> "有项目未备份，可以重试。"
                waiting.isEmpty() -> "所选范围内的文件已备份。"
                else -> ""
            })
        } catch (e: Waiting) { snapshot("waiting", e.message.orEmpty()) }
        catch (e: HostError) { snapshot(if (e.code == "TRANSFER_PAUSED") "waiting" else "error", e.message.orEmpty()) }
        catch (e: SecurityException) { snapshot("waiting", "等待相册权限") }
        catch (e: MediaReadError) { snapshot("error", e.message.orEmpty()) }
        catch (e: IOException) { snapshot("error", if (e is ProtocolException) e.message.orEmpty() else "连接中断。重新连接后可继续备份。") }
        catch (e: Exception) {
            snapshot("error", if (job.phase == "reading") "无法读取手机相簿，请重试。" else "无法完成备份，请重试。")
        }
        return terminal
    }
    private fun recordFailure(hash: String) {
        host.call("/backup/failed", JSONObject().put("taskId", task).put("hashes", JSONArray(listOf(hash))))
        failed++
    }
    private fun upload(asset: Media, hash: String, config: JSONObject) {
        val date = Instant.ofEpochMilli(asset.date).atZone(ZoneId.systemDefault()).toLocalDate()
        val upload = host.call("/backup/prepare", JSONObject().put("taskId", task).put("hash", hash).put("name", asset.name)
            .put("size", asset.size).put("date", date.toString()))
        val id = java.util.UUID.fromString(upload.getString("uploadId")).toString()
        val status = if (upload.has("chunkSize")) JSONObject().put("chunkSize", upload.getInt("chunkSize"))
            .put("total", asset.size).put("status", "queued").put("received", JSONArray()) else host.call("/upload/$id")
        when (status.getString("status")) {
            "done" -> return
            "host_paused" -> throw Waiting("电脑已暂停，请先在电脑上允许继续。")
        }
        val chunk = status.getInt("chunkSize")
        require(chunk in 1..4*1024*1024 && status.getLong("total") == asset.size)
        val offsets = status.getJSONArray("received")
        val received = (0 until offsets.length()).map(offsets::getLong).toHashSet()
        val descriptor = try { service.contentResolver.openFileDescriptor(asset.uri, "r", job.signal) } catch (e: IOException) { null }
            ?: throw LocalMediaError()
        android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { stream ->
            val channel = stream.channel
            val buffer = ByteArray(chunk)
            var offset = 0L
            while (offset < asset.size) {
                job.touch()
                conditions(config)
                val length = minOf(chunk.toLong(), asset.size - offset).toInt()
                if (offset !in received) {
                    try {
                        channel.position(offset)
                        val bytes = ByteBuffer.wrap(buffer, 0, length)
                        while (bytes.hasRemaining()) if (channel.read(bytes) < 0) throw LocalMediaError()
                    } catch (e: IOException) { throw LocalMediaError() }
                    host.chunk(id, offset, buffer, length)
                }
                offset += length
            }
        }
        conditions(config)
        host.call("/upload/$id/complete", JSONObject())
    }
    private class LocalMediaError : IOException()
}
