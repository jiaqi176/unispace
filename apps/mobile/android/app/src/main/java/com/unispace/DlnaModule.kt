package com.unispace

import android.content.Context
import android.net.Uri
import android.net.wifi.WifiManager
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import android.util.Xml
import java.io.*
import java.net.*
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

class DlnaPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(DlnaModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

private const val TRANSPORT = "urn:schemas-upnp-org:service:AVTransport:1"
private const val LIFETIME = 6L * 60 * 60 * 1000

class DlnaModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "UnispaceDlna"
    private data class Device(val address: InetAddress, val control: URL, val name: String, val udn: String?)
    private val worker = Executors.newSingleThreadExecutor()
    private var devices = emptyMap<String, Device>()
    private var media: LocalMedia? = null
    private var active: Device? = null

    private fun run(promise: Promise, work: () -> Any?) {
        worker.execute {
            try { promise.resolve(work()) }
            catch (e: Exception) { promise.reject("DLNA", e.message ?: "投屏操作失败，请重试。") }
        }
    }

    @ReactMethod fun discover(promise: Promise) = run(promise) {
        // 部分电视不回复 M-SEARCH，只周期性发送 ssdp:alive 公告（实测约 4 秒一次），
        // 单轮空结果时再扫一轮，与桌面端策略一致。
        var found = searchOnce()
        if (found.isEmpty()) found = searchOnce()
        devices = found
        JSONArray().apply {
            found.forEach { (id, device) -> put(JSONObject().put("id", id).put("name", device.name).put("address", device.address.hostAddress)) }
        }.toString()
    }

    private fun searchOnce(): Map<String, Device> {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lock = wifi.createMulticastLock("UnispaceDlna").apply { setReferenceCounted(false) }
        val locations = linkedMapOf<URL, InetAddress>()
        try {
            lock.acquire()
            DatagramSocket().use { socket ->
                val group = InetAddress.getByName("239.255.255.250")
                for (target in listOf("urn:schemas-upnp-org:device:MediaRenderer:1", TRANSPORT)) {
                    val request = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: $target\r\n\r\n".toByteArray()
                    socket.send(DatagramPacket(request, request.size, group, 1900))
                }
                // 窗口需覆盖至少一个 ssdp:alive 公告周期（约 4 秒），超时的包不终止接收。
                val deadline = android.os.SystemClock.elapsedRealtime() + 5600
                val buffer = ByteArray(8192)
                while (locations.size < 16) {
                    val remaining = deadline - android.os.SystemClock.elapsedRealtime()
                    if (remaining <= 0) break
                    socket.soTimeout = remaining.toInt()
                    val packet = DatagramPacket(buffer, buffer.size)
                    try { socket.receive(packet) } catch (_: SocketTimeoutException) { continue }
                    val address = packet.address
                    if (address !is Inet4Address || !(address.isSiteLocalAddress || address.isLinkLocalAddress)) continue
                    val location = String(packet.data, 0, packet.length).lineSequence()
                        .firstOrNull { it.substringBefore(':').equals("location", true) }
                        ?.substringAfter(':')?.trim() ?: continue
                    val url = runCatching { URL(location).also { samePeer(it, address) } }.getOrNull() ?: continue
                    locations[url] = address
                }
            }
        } finally { if (lock.isHeld) lock.release() }
        val found = linkedMapOf<String, Device>()
        for ((url, address) in locations) {
            runCatching { describe(url, address) }.getOrNull()?.let { device ->
                // 设备身份优先用 UDN（UUID）：LOCATION 带端口，电视重启换端口后旧 id 会失效、选中态丢失。
                found[device.udn ?: device.control.toExternalForm()] = device
            }
        }
        return found
    }

    @ReactMethod fun cast(id: String, source: String, mime: String, title: String, local: Boolean, positionSeconds: Double, promise: Promise) = run(promise) {
        val position = positionSeconds.toLong()
        val device = devices[id] ?: throw IOException("请重新搜索电视。")
        check(active == null) { "请先停止当前投屏。" }
        val server = if (local) LocalMedia(context, device.address, Uri.parse(source)) else null
        val url = server?.url ?: source
        // 投屏前先做本地校验、失败早报（借鉴 TVBox 的 supportsDlna：不支持的媒体不碰网络）。
        require(url.startsWith("http://")) { "投屏地址需要是局域网 HTTP 直链。" }
        val contentType = server?.mime ?: mime
        val video = contentType.startsWith("video/")
        try {
            check(video || contentType.startsWith("image/")) { "此文件格式无法投屏。" }
            // 部分电视（海信 VIDAA）的 DIDLParser 按 upnp:class 判定媒体类型，
            // 缺失时 MediaItem 类型为空、setUri 抛异常导致无法装载；class 与协议标志对齐桌面端已验证版本。
            val type = if (video) "object.item.videoItem.movie" else "object.item.imageItem"
            val protocol = if (video) "http-get:*:${escape(contentType)}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000" else "http-get:*:*:*"
            val didl = """<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="0"><dc:title>${escape(title)}</dc:title><upnp:class>$type</upnp:class><res protocolInfo="$protocol">${escape(url)}</res></item></DIDL-Lite>"""
            soap(device, "SetAVTransportURI", "<CurrentURI>${escape(url)}</CurrentURI><CurrentURIMetaData>${escape(didl)}</CurrentURIMetaData>")
            // 电视收到 SetAVTransportURI 后只装载媒体、不会自动起播。
            // 借鉴 TVBox 的回调链：用 GetPositionInfo 的 TrackURI 轮询确认装载完成再 Play，
            // 盲等 300ms 只作超时兜底，避免对装载慢的设备起播过早。
            var loaded = false
            for (attempt in 0 until 5) {
                Thread.sleep(400)
                val info = runCatching { soapRequest(device, "GetPositionInfo") }.getOrNull()
                if (info != null && tag(info, "TrackURI") == url) { loaded = true; break }
            }
            if (!loaded) Thread.sleep(300)
            soap(device, "Play", "<Speed>1</Speed>")
            // 断点续播：带进度投放时补一条 Seek；Seek 失败不影响已起播的播放（借鉴 TVBox 容错）。
            if (position > 0) runCatching { soap(device, "Seek", seekBody(position)) }
            media = server
            active = device
            true
        } catch (e: Exception) {
            server?.close()
            throw e
        }
    }

    @ReactMethod fun control(action: String, promise: Promise) = run(promise) {
        val device = active
        if (action == "Stop") {
            try { device?.let { soap(it, "Stop") } }
            finally { media?.close(); media = null; active = null }
        } else {
            check(action == "Play" || action == "Pause")
            checkNotNull(device) { "请先投放内容。" }
            soap(device, action, if (action == "Play") "<Speed>1</Speed>" else "")
        }
        true
    }

    private fun samePeer(url: URL, peer: InetAddress) {
        require(url.protocol == "http" && url.userInfo == null && url.host == peer.hostAddress && url.port in -1..65535)
    }

    private fun connection(url: URL) = (url.openConnection(Proxy.NO_PROXY) as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 1400
        readTimeout = 1600
    }

    private fun describe(url: URL, peer: InetAddress): Device? {
        val http = connection(url)
        try {
            if (http.responseCode != 200) return null
            val data = http.inputStream.use { it.readNBytes(128 * 1024 + 1) }
            if (data.size > 128 * 1024) return null
            val xml = Xml.newPullParser().apply { setInput(data.inputStream(), null) }
            var name = "DLNA 设备"
            var udn: String? = null
            var urlBase: String? = null
            var control: String? = null
            var serviceDepth = -1
            var matching = false
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType == XmlPullParser.START_TAG) when (xml.name) {
                    "friendlyName" -> name = xml.nextText().take(100)
                    "UDN" -> udn = xml.nextText().take(200)
                    "URLBase" -> urlBase = xml.nextText().take(300)
                    "service" -> { serviceDepth = xml.depth; matching = false; control = null }
                    "serviceType" -> if (serviceDepth >= 0) matching = xml.nextText().startsWith("urn:schemas-upnp-org:service:AVTransport:")
                    "controlURL" -> if (serviceDepth >= 0) control = xml.nextText()
                }
                if (xml.eventType == XmlPullParser.END_TAG && xml.name == "service" && xml.depth == serviceDepth) {
                    if (matching && !control.isNullOrBlank()) {
                        // 相对地址优先按 URLBase 解析：部分电视（如海信）的 URLBase 与描述文件所在目录不同，
                        // 按 location 目录拼接会得到错误路径，设备会返回 400。
                        val base = urlBase?.takeIf { it.startsWith("http") }?.let { runCatching { URL(it) }.getOrNull() } ?: url
                        val endpoint = URL(base, control)
                        samePeer(endpoint, peer)
                        return Device(peer, endpoint, name, udn)
                    }
                    serviceDepth = -1
                }
            }
            return null
        } finally { http.disconnect() }
    }

    private fun soap(device: Device, action: String, args: String = "") = soapRequest(device, action, args)

    private fun soapRequest(device: Device, action: String, args: String = ""): String {
        val http = connection(device.control)
        try {
            val body = """<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:$action xmlns:u="$TRANSPORT"><InstanceID>0</InstanceID>$args</u:$action></s:Body></s:Envelope>"""
            val data = body.toByteArray()
            http.requestMethod = "POST"
            http.setRequestProperty("Content-Type", "text/xml; charset=utf-8")
            http.setRequestProperty("SOAPACTION", "\"$TRANSPORT#$action\"")
            http.setFixedLengthStreamingMode(data.size)
            http.doOutput = true
            http.outputStream.use { it.write(data) }
            val code = http.responseCode
            val response = runCatching {
                val stream = if (code in 200..299) http.inputStream else http.errorStream
                stream?.readNBytes(16 * 1024)?.toString(Charsets.UTF_8).orEmpty()
            }.getOrDefault("")
            val fault = faultDetail(response)
            if (code !in 200..299) {
                throw IOException(fault?.let { "设备拒绝了指令：$it" } ?: "电视未接受投屏指令，请检查电视状态和文件格式。")
            }
            // 个别设备 2xx 响应里仍携带 SOAP Fault
            if (fault != null) throw IOException("设备拒绝了指令：$fault")
            return response
        } finally { http.disconnect() }
    }

    private fun tag(xml: String, name: String): String? =
        Regex("<$name>(.*?)</$name>", RegexOption.DOT_MATCHES_ALL).find(xml)?.groupValues?.get(1)?.trim()?.takeIf { it.isNotEmpty() }

    private fun faultDetail(response: String): String? {
        // 设备拒绝指令时 SOAP Fault 里带有真实原因（如海信的 UPnPError 描述），
        // 透传给前端比泛化提示更利于排障。
        return tag(response, "faultstring") ?: tag(response, "errorDescription")
    }

    private fun parseRelTime(value: String?): Long {
        val parts = value?.split(':')?.takeIf { it.size == 3 } ?: return 0
        return (parts[0].toLongOrNull() ?: 0) * 3600 + (parts[1].toLongOrNull() ?: 0) * 60 + (parts[2].toLongOrNull() ?: 0)
    }

    private fun seekBody(position: Long): String {
        // REL_TIME 必须是 HH:MM:SS：小时位不能丢，否则超过 1 小时的素材续播位置会错。
        return "<Unit>REL_TIME</Unit><Target>${position / 3600}:${(position % 3600 / 60).toString().padStart(2, '0')}:${(position % 60).toString().padStart(2, '0')}</Target>"
    }

    private val resumeStore by lazy {
        context.applicationContext.getSharedPreferences("dlna-resume", Context.MODE_PRIVATE)
    }

    @ReactMethod fun position(promise: Promise) = run(promise) {
        val device = checkNotNull(active) { "请先投放内容。" }
        val info = soapRequest(device, "GetPositionInfo")
        JSONArray().put(parseRelTime(tag(info, "RelTime"))).put(parseRelTime(tag(info, "TrackDuration"))).toString()
    }

    @ReactMethod fun getResume(key: String, promise: Promise) = run(promise) {
        resumeStore.getLong(key, 0L)
    }

    @ReactMethod fun setResume(key: String, seconds: Double, promise: Promise) = run(promise) {
        resumeStore.edit().putLong(key, seconds.toLong()).apply()
        true
    }

    private fun escape(value: String) = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
}

private class LocalMedia(context: Context, private val peer: InetAddress, private val uri: Uri) : Closeable {
    private val resolver = context.contentResolver
    val mime: String
    private val length: Long
    private val path = "/" + UUID.randomUUID()
    private val server: ServerSocket
    private val pool = ThreadPoolExecutor(2, 4, 20, TimeUnit.SECONDS, ArrayBlockingQueue(8))
    private val connections = mutableSetOf<Socket>()
    val url: String

    init {
        require(uri.scheme == "content" && uri.authority == "media") { "无法读取本机相册文件。" }
        mime = resolver.getType(uri)?.lowercase(Locale.ROOT)?.takeIf { it.matches(Regex("(image|video)/[a-z0-9.+-]+")) }
            ?: throw IOException("此文件格式无法投屏。")
        length = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1
        require(length > 0) { "无法读取本机相册文件。" }
        val address = DatagramSocket().use { socket -> socket.connect(peer, 1900); socket.localAddress }
        require(address is Inet4Address && !address.isAnyLocalAddress && !address.isLoopbackAddress) { "请将手机和电视连接到同一局域网。" }
        server = ServerSocket(0, 8, address).apply { soTimeout = 1000 }
        url = "http://${address.hostAddress}:${server.localPort}$path"
        Thread(::accept, "UnispaceCast").apply { isDaemon = true; start() }
    }

    private fun accept() {
        val deadline = android.os.SystemClock.elapsedRealtime() + LIFETIME
        try {
            while (!server.isClosed && android.os.SystemClock.elapsedRealtime() < deadline) {
                val socket = try { server.accept() } catch (_: SocketTimeoutException) { continue }
                if (socket.inetAddress != peer) { socket.close(); continue }
                synchronized(connections) {
                    if (server.isClosed) { socket.close(); return }
                    connections.add(socket)
                    try {
                        pool.execute {
                            try { socket.use { serve(it) } } catch (_: IOException) { }
                            finally { synchronized(connections) { connections.remove(socket) } }
                        }
                    } catch (_: java.util.concurrent.RejectedExecutionException) {
                        connections.remove(socket)
                        socket.close()
                    }
                }
            }
        } catch (_: IOException) { } finally { close() }
    }

    private fun serve(socket: Socket) {
        socket.soTimeout = 4000
        val input = BufferedInputStream(socket.getInputStream())
        val header = ByteArrayOutputStream()
        var tail = 0
        while (header.size() < 8192) {
            val byte = input.read()
            if (byte < 0) return
            header.write(byte)
            tail = (tail shl 8) or byte
            if (tail == 0x0d0a0d0a) break
        }
        if (tail != 0x0d0a0d0a) return
        val lines = header.toString("US-ASCII").split("\r\n")
        val request = lines.first().split(' ')
        val out = BufferedOutputStream(socket.getOutputStream())
        fun respond(status: String, headers: String) {
            out.write("HTTP/1.1 $status\r\nConnection: close\r\n$headers\r\n".toByteArray())
            out.flush()
        }
        if (request.size != 3 || request[1] != path || request[0] !in listOf("GET", "HEAD")) {
            respond("404 Not Found", "Content-Length: 0\r\n")
            return
        }
        val range = lines.drop(1).firstOrNull { it.substringBefore(':').equals("range", true) }?.substringAfter(':')?.trim()
        val bounds = range?.let { byteRange(it, length) }
        if (range != null && bounds == null) {
            respond("416 Range Not Satisfiable", "Content-Range: bytes */$length\r\nContent-Length: 0\r\n")
            return
        }
        val (start, end) = bounds ?: (0L to length - 1)
        val count = end - start + 1
        val headers = "Content-Type: $mime\r\nAccept-Ranges: bytes\r\nContent-Length: $count\r\n" +
            (if (bounds != null) "Content-Range: bytes $start-$end/$length\r\n" else "")
        val status = if (bounds == null) "200 OK" else "206 Partial Content"
        if (request[0] == "HEAD") { respond(status, headers); return }
        resolver.openAssetFileDescriptor(uri, "r")?.use { asset ->
            asset.createInputStream().use { media ->
                var offset = start
                while (offset > 0) {
                    val skipped = media.skip(offset)
                    if (skipped <= 0) return
                    offset -= skipped
                }
                respond(status, headers)
                val buffer = ByteArray(64 * 1024)
                var remaining = count
                while (remaining > 0) {
                    val read = media.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    remaining -= read
                }
                out.flush()
            }
        }
    }

    override fun close() {
        runCatching { server.close() }
        synchronized(connections) {
            connections.forEach { runCatching { it.close() } }
            connections.clear()
            pool.shutdownNow()
        }
    }
}

private fun byteRange(value: String, length: Long): Pair<Long, Long>? {
    val match = Regex("bytes=([0-9]*)-([0-9]*)").matchEntire(value) ?: return null
    val (first, last) = match.destructured
    if (first.isEmpty()) {
        val suffix = last.toLongOrNull()?.takeIf { it > 0 } ?: return null
        return maxOf(0, length - suffix) to length - 1
    }
    val start = first.toLongOrNull()?.takeIf { it < length } ?: return null
    val end = if (last.isEmpty()) length - 1 else minOf(last.toLongOrNull() ?: return null, length - 1)
    return if (end >= start) start to end else null
}
