package com.unispace

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.pm.ServiceInfo
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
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
    @ReactMethod fun albums(promise: Promise) {
        worker.execute {
            try {
                val items = media(context, true, null, 0).distinctBy { it.album }.map {
                    JSONObject().put("id", it.album).put("name", it.albumName)
                }
                promise.resolve(JSONArray(items).toString())
            } catch (e: Exception) { promise.reject("MEDIA", "无法读取相簿。", e) }
        }
    }
    @ReactMethod fun state(raw: String, promise: Promise) {
        try {
            val key = Connection(raw).key
            promise.resolve(BackupService.state.takeIf { it.key == key }?.json ?: "{}")
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
    @ReactMethod fun start(raw: String, task: String, promise: Promise) {
        try {
            val session = Connection(raw)
            check(!BackupService.running) { "已有一项备份在运行。" }
            BackupService.running = true
            BackupService.state = Snapshot(session.key, JSONObject().put("task", task).put("status", "scanning").toString())
            try {
                context.startForegroundService(Intent(context, BackupService::class.java).putExtra("session", raw).putExtra("task", task))
            } catch (e: Exception) {
                BackupService.running = false
                BackupService.state = Snapshot("", "{}")
                throw e
            }
            promise.resolve(null)
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
    @ReactMethod fun startMany(raw: String, tasks: String, promise: Promise) {
        try {
            val session = Connection(raw)
            check(!BackupService.running) { "已有一项备份在运行。" }
            val list = JSONArray(tasks)
            check(list.length() > 0) { "没有可执行的备份任务。" }
            val ids = (0 until list.length()).map(list::getString)
            BackupService.running = true
            BackupService.state = Snapshot(session.key, JSONObject().put("task", ids.first()).put("status", "scanning").toString())
            try {
                context.startForegroundService(Intent(context, BackupService::class.java).putExtra("session", raw).putExtra("tasks", tasks))
            } catch (e: Exception) {
                BackupService.running = false
                BackupService.state = Snapshot("", "{}")
                throw e
            }
            promise.resolve(null)
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
    @ReactMethod fun pause(raw: String, promise: Promise) {
        try {
            if (BackupService.state.key == Connection(raw).key) BackupService.paused = true
            promise.resolve(null)
        } catch (e: Exception) { promise.reject("BACKUP", e.message, e) }
    }
}

internal data class Snapshot(val key: String, val json: String)

class BackupService : Service() {
    companion object {
        @Volatile internal var state = Snapshot("", "{}")
        @Volatile internal var running = false
        @Volatile internal var paused = false
        private const val CHANNEL = "album_backup"
        private const val NOTIFICATION = 2051
    }
    private val worker = Executors.newSingleThreadExecutor()
    private var started = false
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (started) return START_NOT_STICKY
        val raw = intent?.getStringExtra("session")
        val tasksRaw = intent?.getStringExtra("tasks")
        val single = intent?.getStringExtra("task")
        val ids = when {
            tasksRaw != null -> runCatching {
                val array = JSONArray(tasksRaw)
                (0 until array.length()).map(array::getString)
            }.getOrDefault(emptyList())
            single != null -> listOf(single)
            else -> emptyList()
        }
        if (raw == null || ids.isEmpty()) {
            running = false
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "相册备份", NotificationManager.IMPORTANCE_LOW))
        startForeground(NOTIFICATION, notification("正在检查相册", 0, 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        started = true
        worker.execute {
            try {
                for (id in ids) {
                    if (paused) break
                    Runner(this, Connection(raw), id).run()
                    val status = runCatching { JSONObject(state.json).optString("status") }.getOrDefault("")
                    if (status == "waiting" || status == "error") break
                }
            } finally {
                Handler(Looper.getMainLooper()).post {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf(startId)
                    paused = false
                    running = false
                }
            }
        }
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) {
        paused = true
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }
    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }
    internal fun progress(done: Int, total: Int) {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification("已处理 $done / $total 项", done, total))
    }
    private fun notification(text: String, done: Int, total: Int): Notification {
        val open = android.app.PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), android.app.PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setContentTitle("UniSpace 相册备份").setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setOngoing(true).setOnlyAlertOnce(true)
            .setProgress(total, done, total == 0).setContentIntent(open).build()
    }
}

private class Connection(raw: String) {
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
    fun call(path: String, body: JSONObject? = null, authenticated: Boolean = true): JSONObject =
        execute(path, body?.toString()?.toRequestBody(json), authenticated, false)
    fun chunk(id: String, offset: Long, buffer: ByteArray, length: Int) {
        execute("/upload/$id/chunk?offset=$offset", buffer.toRequestBody(binary, 0, length), true, true)
    }
    private fun execute(path: String, body: RequestBody?, authenticated: Boolean, put: Boolean): JSONObject {
        val request = Request.Builder().url(endpoint + path)
        if (authenticated) request.header("Authorization", "Bearer $token")
        if (body != null) request.method(if (put) "PUT" else "POST", body)
        client.newCall(request.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val error = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                throw HostError(response.code, error?.optString("code").orEmpty(), error?.optString("message") ?: "电脑返回 ${response.code}。")
            }
            return JSONObject(text)
        }
    }
}

private class HostError(val status: Int, val code: String, message: String) : IOException(message)
private class Waiting(message: String) : IOException(message)
private data class Media(val id: String, val uri: android.net.Uri, val name: String, val size: Long,
                         val date: Long, val width: Int, val height: Int, val album: String, val albumName: String)
private fun collections() = listOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
private fun permission(context: Context, video: Boolean): Boolean {
    val read = if (Build.VERSION.SDK_INT < 33) Manifest.permission.READ_EXTERNAL_STORAGE
        else if (video) Manifest.permission.READ_MEDIA_VIDEO else Manifest.permission.READ_MEDIA_IMAGES
    return context.checkSelfPermission(read) == PackageManager.PERMISSION_GRANTED
}
private fun media(context: Context, videos: Boolean, album: String?, after: Long): List<Media> {
    val result = mutableListOf<Media>()
    val columns = arrayOf("_id", "_display_name", "_size", "datetaken", "date_added", "width", "height", "bucket_id", "bucket_display_name", "volume_name")
    for ((index, collection) in collections().withIndex()) {
        if ((index == 1 && !videos) || !permission(context, index == 1)) continue
        context.contentResolver.query(collection, columns, "is_pending=0 AND date_added>=?", arrayOf((after / 1000).toString()), "_id ASC")?.use { cursor ->
            while (cursor.moveToNext()) {
                val name = cursor.getString(1) ?: continue
                val taken = cursor.getLong(3).takeIf { it > 0 } ?: cursor.getLong(4) * 1000
                val bucket = "${cursor.getString(9)}:${cursor.getString(7)}"
                if (taken <= 0 || cursor.isNull(2) || (album != null && bucket != album)) continue
                val id = cursor.getLong(0)
                result.add(Media("$index:${cursor.getString(9)}:$id", android.content.ContentUris.withAppendedId(collection, id),
                    name, cursor.getLong(2), taken, cursor.getInt(5), cursor.getInt(6), bucket, cursor.getString(8) ?: "其他"))
            }
        }
    }
    return result
}

private class Runner(private val service: BackupService, private val host: Connection, private val task: String) {
    private var result = 0
    private var failed = 0
    private var total = 0
    private var startedAt = 0L
    private var processed = 0
    private val fingerprints = service.getSharedPreferences("backup_fingerprints", Context.MODE_PRIVATE)
    private val deviceScope = android.provider.Settings.Secure.getString(service.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
    private fun fingerprint(asset: Media): String {
        val input = "$deviceScope:${asset.id}|${asset.date}|${asset.width}|${asset.height}|${asset.size}"
        fingerprints.getString(asset.id, null)?.takeIf { it.startsWith("$input;") }?.let { return it.substringAfterLast(';') }
        // 轻量内容指纹：元数据 + 文件前 1 MiB 内容（不超过 1 MiB 的文件即完整内容），按资产缓存以支持增量去重。
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update(input.toByteArray())
        runCatching {
            service.contentResolver.openInputStream(asset.uri)?.use { stream ->
                val buffer = ByteArray(1024 * 1024)
                var total = 0
                while (total < buffer.size) {
                    val read = stream.read(buffer, total, buffer.size - total)
                    if (read < 0) break
                    total += read
                }
                digest.update(buffer, 0, total)
            }
        }
        val hash = digest.digest().joinToString("") { "%02x".format(it) }
        fingerprints.edit().putString(asset.id, "$input;$hash").apply()
        return hash
    }
    private fun snapshot(status: String, message: String = "") {
        val elapsed = android.os.SystemClock.elapsedRealtime() - startedAt
        val eta = if (status == "running" && processed > 0) elapsed * (total - result - failed).coerceAtLeast(0) / processed / 1000 else 0
        BackupService.state = Snapshot(host.key, JSONObject().put("task", task).put("status", status).put("message", message)
            .put("done", result).put("failed", failed).put("total", total).put("eta", eta).toString())
    }
    private fun conditions(config: JSONObject) {
        if (BackupService.paused) throw Waiting("已暂停")
        if (!permission(service, false) || config.getBoolean("includeVideos") && !permission(service, true)) throw Waiting("等待相册权限")
        if (config.getBoolean("wifiOnly")) {
            val network = service.getSystemService(ConnectivityManager::class.java)
            if (network.getNetworkCapabilities(network.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) != true) throw Waiting("等待 Wi-Fi")
        }
        if (config.getBoolean("chargingOnly")) {
            val charging = service.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
            if (charging == 0) throw Waiting("等待充电")
        }
    }
    fun run() {
        try {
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
            val assets = media(service, config.getBoolean("includeVideos"), config.optString("album").takeUnless { it.isBlank() || it == "null" }, after)
                .map { it to fingerprint(it) }
            total = assets.size
            startedAt = android.os.SystemClock.elapsedRealtime()
            snapshot("running")
            val waiting = mutableListOf<Pair<Media, String>>()
            for (batch in assets.chunked(500)) {
                conditions(config)
                val check = host.call("/backup/check", JSONObject().put("taskId", task).put("hashes", JSONArray(batch.map { it.second })))
                val missing = check.getJSONArray("missing")
                val hashes = (0 until missing.length()).map(missing::getString).toHashSet()
                waiting.addAll(batch.filter { it.second in hashes })
                result += batch.count { it.second !in hashes }
            }
            for ((asset, hash) in waiting) {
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
                if (processed % 10 == 0 || processed == waiting.size) service.progress(result + failed, total)
            }
            snapshot(if (failed > 0) "failed" else "done", if (failed > 0) "有项目未备份，可以重试。" else "")
        } catch (e: Waiting) { snapshot("waiting", e.message.orEmpty()) }
        catch (e: HostError) { snapshot(if (e.code == "TRANSFER_PAUSED") "waiting" else "error", e.message.orEmpty()) }
        catch (e: IOException) { snapshot("error", if (e is ProtocolException) e.message.orEmpty() else "连接中断。重新连接后可继续备份。") }
        catch (e: Exception) { snapshot("error", "无法完成备份，请检查相册权限后重试。") }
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
        val descriptor = try { service.contentResolver.openFileDescriptor(asset.uri, "r") } catch (e: IOException) { null }
            ?: throw LocalMediaError()
        android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { stream ->
            val channel = stream.channel
            val buffer = ByteArray(chunk)
            var offset = 0L
            while (offset < asset.size) {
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
