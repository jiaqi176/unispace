package com.unispace

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.ContentValues
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import com.facebook.react.bridge.*
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class TransferPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(TransferModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class TransferService : Service() {
    companion object {
        private const val CHANNEL = "file_transfer"
        private const val NOTIFICATION = 2052
        private val main = android.os.Handler(android.os.Looper.getMainLooper())
        private var workRemaining: () -> Boolean = { false }
        private var startPending = false
        private var running: TransferService? = null

        fun sync(context: android.content.Context, hasWork: () -> Boolean) {
            main.post {
                workRemaining = hasWork
                if (hasWork()) {
                    if (!startPending && running == null) {
                        startPending = true
                        try {
                            context.startForegroundService(Intent(context, TransferService::class.java))
                        } catch (error: Exception) {
                            startPending = false
                            android.util.Log.w("TransferService", "Unable to keep transfers active in background", error)
                        }
                    }
                } else {
                    // A pending start must enter the foreground before it can be stopped.
                    running?.finish()
                }
            }
        }
    }

    private fun finish() {
        if (running === this) running = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "文件传输", NotificationManager.IMPORTANCE_LOW))
        val open = android.app.PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), android.app.PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CHANNEL)
            .setContentTitle("UniSpace 文件传输")
            .setContentText("正在后台传输文件，请保持 Wi-Fi 连接")
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open).build()
        startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        startPending = false
        running = this
        if (!workRemaining()) finish()
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) {
        finish()
    }
    override fun onDestroy() {
        if (running === this) running = null
        super.onDestroy()
    }
}

class TransferModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "UnispaceTransfer"
    private val dispatcher = Executors.newSingleThreadExecutor()
    private val storage = File(context.filesDir, "transfers").apply { mkdirs() }
    private val prefs = context.getSharedPreferences("unispace_transfers", 0)
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(5, TimeUnit.SECONDS).readTimeout(45, TimeUnit.SECONDS).writeTimeout(45, TimeUnit.SECONDS).build()
    private val jsonMedia = "application/json".toMediaType()
    private val binary = "application/octet-stream".toMediaType()
    private var picker: Promise? = null
    private val active = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val paused = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val cancelled = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val lock = Any()
    private val observer = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, intent: Intent?) {
            if (requestCode != 4943) return
            val promise = picker ?: return
            picker = null
            if (resultCode != Activity.RESULT_OK || intent == null) { promise.resolve("[]"); return }
            val documents = mutableListOf<Uri>()
            intent.clipData?.let { clip -> for (i in 0 until clip.itemCount) documents.add(clip.getItemAt(i).uri) }
            if (documents.isEmpty()) intent.data?.let(documents::add)
            try {
                val result = org.json.JSONArray()
                for (uri in documents.distinct().take(32)) {
                    context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    val doc = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                        if (!cursor.moveToFirst() || cursor.isNull(1)) null else JSONObject().put("name", cursor.getString(0)).put("size",cursor.getLong(1)).put("uri",uri.toString())
                    } ?: throw IOException("此文件没有可读取的大小信息。")
                    result.put(doc)
                }
                promise.resolve(result.toString())
            } catch (e: Exception) { promise.reject("DOCUMENT",e.message,e) }
        }
    }
    init { context.addActivityEventListener(observer) }

    @ReactMethod
    fun pick(images: Boolean, promise: Promise) {
        val activity = reactApplicationContext.currentActivity ?: run { promise.reject("DOCUMENT","文件选择器不可用。"); return }
        activity.runOnUiThread {
            if (picker != null) { promise.reject("DOCUMENT","已有文件选择器打开。"); return@runOnUiThread }
            picker = promise
            try {
                activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = if(images) "image/*" else "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                },4943)
            } catch(e:Exception) { picker=null; promise.reject("DOCUMENT",e.message,e) }
        }
    }

    private fun get(id:String): JSONObject? = synchronized(lock) { prefs.getString(id,null)?.let(::JSONObject) }
    private fun save(task:JSONObject) { synchronized(lock) { check(prefs.edit().putString(task.getString("id"), task.toString()).commit()) } }
    private fun base(host:String,port:Int):String {
        val octets = host.split('.').map { it.toIntOrNull() ?: -1 }
        require(octets.size==4 && octets.all { it in 0..255 } && (octets[0]==10 || octets[0]==172 && octets[1] in 16..31 || octets[0]==192 && octets[1]==168) && port in 1..65535)
        return "http://$host:$port/api/v1"
    }
    @ReactMethod
    fun tasks(server:String, account:String, promise:Promise) {
        val result=org.json.JSONArray()
        synchronized(lock) {
            prefs.all.values.mapNotNull { raw -> (raw as? String)?.let { runCatching { JSONObject(it) }.getOrNull() } }
                .filter { it.optString("server")==server && it.optString("account")==account }.sortedByDescending { it.optLong("created") }.take(100).forEach {
                    if(it.optString("status") in listOf("queued","running") && !active.contains(it.getString("id"))) it.put("status","paused")
                    result.put(it)
                }
        }
        promise.resolve(result.toString())
    }
    @ReactMethod
    fun start(server:String,account:String,host:String,port:Int,token:String,raw:String,promise:Promise) {
        try {
            val task=JSONObject(raw).put("id",UUID.randomUUID().toString()).put("server",server).put("account",account)
                .put("status","queued").put("transferred",0).put("created",System.currentTimeMillis())
            val endpoint=base(host,port)
            save(task)
            launch(task,endpoint,token)
            promise.resolve(task.getString("id"))
        } catch(e:Exception){promise.reject("TRANSFER",e.message,e)}
    }
    @ReactMethod
    fun control(server:String,account:String,host:String,port:Int,token:String,id:String,action:String,promise:Promise) {
        try {
            val task=get(id) ?: throw IOException("传输任务不存在。")
            require(task.getString("server")==server && task.getString("account")==account)
            require(task.optString("status") !in listOf("done","cancelled"))
            val endpoint=base(host,port)
            when(action) {
                "pause" -> paused.add(id)
                "resume" -> { check(!active.contains(id)) { "任务正在处理上一项操作。" }; launch(task,endpoint,token,resume=true) }
                "cancel" -> { cancelled.add(id); if(!active.contains(id)) launch(task,endpoint,token) }
                else -> error("未知传输操作。")
            }
            promise.resolve(null)
        } catch(e:Exception){promise.reject("TRANSFER",e.message,e)}
    }
    private class HttpError(val status:Int,message:String,val code:String=""): IOException(message)
    private fun request(endpoint:String,token:String,path:String) = Request.Builder().url(endpoint+path).header("Authorization","Bearer $token")
    private fun failure(status:Int,text:String):HttpError {
        val fallback="电脑返回 $status。"
        val error = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
        return HttpError(status, error?.optString("message", fallback) ?: fallback, error?.optString("code").orEmpty())
    }
    private fun message(error:Exception):String = when(error) {
        is HttpError -> error.message ?: "传输失败，请重试。"
        is java.net.ConnectException, is java.net.SocketTimeoutException, is java.net.UnknownHostException, is java.net.NoRouteToHostException -> "无法连接电脑。请检查 Wi-Fi 和电脑服务状态后重试。"
        else -> error.message?.takeIf { it.isNotBlank() } ?: "传输失败，请重试。"
    }
    private fun json(endpoint:String,token:String,path:String,body:JSONObject?=null):JSONObject {
        val route=request(endpoint,token,path)
        if(body!=null) route.post(body.toString().toRequestBody(jsonMedia))
        client.newCall(route.build()).execute().use { response ->
            val value=response.body?.string().orEmpty()
            if(!response.isSuccessful) throw failure(response.code,value)
            return JSONObject(value)
        }
    }
    private fun <T> retry(run:()->T):T {
        for(attempt in 0..3) {
            try { return run() } catch(error:IOException) {
                if(attempt==3 || error is HttpError && error.status < 500) throw error
                Thread.sleep(2000L shl attempt)
            }
        }
        error("Retry exhausted")
    }
    private fun syncKeepAlive() = TransferService.sync(context) { active.isNotEmpty() }
    private fun launch(task:JSONObject,endpoint:String,token:String,resume:Boolean=false) {
        val id=task.getString("id")
        if(!active.add(id)) return
        syncKeepAlive()
        task.put("status","queued").remove("error")
        save(task)
        dispatcher.execute {
            try {
                val remote=task.optString("uploadId")
                if(!cancelled.contains(id) && !paused.contains(id)) {
                    task.put("status","running"); save(task)
                    if(task.getString("direction")=="upload") upload(task,endpoint,token,resume) else download(task,endpoint,token)
                }
                if(cancelled.contains(id)) {
                    val uploadId=task.optString("uploadId",remote)
                    if(uploadId.isNotEmpty()) json(endpoint,token,"/transfer/tasks/$uploadId/cancel",JSONObject())
                    File(storage,"$id.part").delete()
                    task.put("status","cancelled")
                } else if(paused.contains(id) && task.optString("status")!="done") {
                    val uploadId=task.optString("uploadId",remote)
                    if(uploadId.isNotEmpty()) json(endpoint,token,"/transfer/tasks/$uploadId/pause",JSONObject())
                    task.put("status","paused")
                }
            } catch(e:Exception) {
                val remotePause = e is HttpError && e.code == "TRANSFER_PAUSED"
                task.put("status", if(remotePause) "paused" else "failed")
                    .put("error", if(remotePause) e.message ?: "电脑已暂停此传输。" else message(e))
            } finally {
                task.put("speed",0)
                synchronized(lock) {
                    cancelled.remove(id)
                    paused.remove(id)
                    active.remove(id)
                    save(task)
                }
                syncKeepAlive()
            }
        }
    }
    private fun stopped(id:String)=paused.contains(id)||cancelled.contains(id)
    private fun upload(task:JSONObject,endpoint:String,token:String,resume:Boolean) {
        val id=task.getString("id")
        val total=task.getLong("size")
        val uri=Uri.parse(task.getString("uri"))
        require(uri.scheme=="content" && total in 0..200_000_000_000)
        var uploadId=task.optString("uploadId")
        if(uploadId.isEmpty()) {
            val init=JSONObject().put("mountId",task.getString("mountId")).put("path",task.getString("path")).put("name",task.getString("name")).put("size",total)
            uploadId=json(endpoint,token,"/upload/init",init).getString("uploadId")
            task.put("uploadId",uploadId); save(task)
        }
        val status=retry { json(endpoint,token,"/upload/$uploadId") }
        if(status.getString("status")=="done") { task.put("status","done").put("transferred",total); return }
        if(status.getString("status")=="host_paused") throw HttpError(409,"电脑已暂停此传输。请先在电脑上允许继续。","TRANSFER_PAUSED")
        if(status.getString("status")=="paused") {
            if(!resume) throw HttpError(409,"电脑已暂停此传输。","TRANSFER_PAUSED")
            json(endpoint,token,"/transfer/tasks/$uploadId/resume",JSONObject())
        }
        val chunk=status.getInt("chunkSize")
        require(chunk in 1..4*1024*1024 && status.getLong("total")==total)
        val offsets=status.getJSONArray("received")
        val received=HashSet<Long>()
        for(i in 0 until offsets.length()) received.add(offsets.getLong(i))
        var transferred=received.sumOf { minOf(chunk.toLong(),total-it) }
        task.put("transferred",transferred); save(task)
        val started=System.nanoTime()
        val resumed=transferred
        val descriptor=context.contentResolver.openFileDescriptor(uri,"r") ?: throw IOException("无法读取源文件。")
        android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor).use { stream ->
            val channel=stream.channel
            val buffer=ByteArray(chunk)
            var offset=0L
            while(offset<total && !stopped(id)) {
                val length=minOf(chunk.toLong(),total-offset).toInt()
                if(!received.contains(offset)) {
                    channel.position(offset)
                    val bytes=java.nio.ByteBuffer.wrap(buffer,0,length)
                    while(bytes.hasRemaining()) if(channel.read(bytes)<0) throw IOException("源文件已变化。")
                    retry {
                        val req=request(endpoint,token,"/upload/$uploadId/chunk?offset=$offset").put(buffer.toRequestBody(binary,0,length)).build()
                        client.newCall(req).execute().use { if(!it.isSuccessful) throw failure(it.code,it.body?.string().orEmpty()) }
                    }
                    transferred+=length
                    task.put("transferred",transferred).put("speed",rate(transferred-resumed,started)); save(task)
                }
                offset+=length
            }
        }
        if(!stopped(id)) { retry { json(endpoint,token,"/upload/$uploadId/complete",JSONObject()) }; task.put("status","done") }
    }
    private fun rate(bytes:Long,started:Long):Long = (bytes / ((System.nanoTime()-started).coerceAtLeast(1_000_000L)/1e9)).toLong()
    private fun download(task:JSONObject,endpoint:String,token:String) {
        val id=task.getString("id")
        val part=File(storage,"$id.part")
        val total=task.getLong("size")
        require(total>=0)
        val path="/fs/download?mountId=${Uri.encode(task.getString("mountId"))}&path=${Uri.encode(task.getString("path"))}"
        val started=System.nanoTime()
        val resumed=part.length()
        if(resumed>total) throw IOException("本地下载进度异常。")
        retry {
            if(stopped(id)) return@retry
            val offset=part.length()
            if(offset==total && part.exists()) return@retry
            val builder=request(endpoint,token,path)
            if(offset>0) {
                builder.header("Range","bytes=$offset-")
                task.optString("etag").takeIf { it.isNotBlank() }?.let { builder.header("If-Range",it) }
            }
            client.newCall(builder.build()).execute().use { response ->
                if(!response.isSuccessful) throw failure(response.code,response.body?.string().orEmpty())
                val body=response.body ?: throw IOException("没有收到文件内容。")
                if((offset>0 && (response.code!=206 || response.header("Content-Range")!="bytes $offset-${total-1}/$total" || task.optString("etag")!=response.header("ETag"))) || body.contentLength()!=total-offset) throw HttpError(409,"电脑上的文件已变化，请取消后重新下载。")
                response.header("ETag")?.let { task.put("etag",it); save(task) }
                var written=offset
                RandomAccessFile(part,"rw").use { file ->
                    file.seek(offset)
                    val data=ByteArray(128*1024)
                    var lastUpdate=0L
                    body.byteStream().use { input ->
                        while(!stopped(id)) {
                            val read=input.read(data)
                            if(read<0) break
                            file.write(data,0,read); written+=read
                            val now=System.currentTimeMillis()
                            if(now-lastUpdate>=300){ task.put("transferred",written).put("speed",rate(written-resumed,started));save(task);lastUpdate=now }
                        }
                    }
                    file.fd.sync()
                }
                task.put("transferred",written);save(task)
                if(!stopped(id) && written!=total) throw IOException("下载中断。")
            }
        }
        if(stopped(id)) return
        val resolver=context.contentResolver
        val destination=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME,task.getString("name"));put(MediaStore.Downloads.MIME_TYPE,"application/octet-stream")
            put(MediaStore.Downloads.RELATIVE_PATH,"${Environment.DIRECTORY_DOWNLOADS}/Unispace");put(MediaStore.Downloads.IS_PENDING,1)
        }) ?: throw IOException("无法保存到下载目录。")
        try {
            resolver.openOutputStream(destination)?.use { output->part.inputStream().use { it.copyTo(output) } } ?: throw IOException("无法写入下载目录。")
            resolver.update(destination,ContentValues().apply { put(MediaStore.Downloads.IS_PENDING,0) },null,null)
            part.delete()
            task.put("status","done")
        } catch(e:Exception) { resolver.delete(destination,null,null); throw e }
    }
}
