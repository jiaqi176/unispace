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
    private data class Device(val address: InetAddress, val control: URL, val name: String)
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
                val deadline = android.os.SystemClock.elapsedRealtime() + 2600
                val buffer = ByteArray(8192)
                while (locations.size < 16) {
                    val remaining = deadline - android.os.SystemClock.elapsedRealtime()
                    if (remaining <= 0) break
                    socket.soTimeout = remaining.toInt()
                    val packet = DatagramPacket(buffer, buffer.size)
                    try { socket.receive(packet) } catch (_: SocketTimeoutException) { break }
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
            runCatching { describe(url, address) }.getOrNull()?.let { found[it.control.toExternalForm()] = it }
        }
        devices = found
        JSONArray().apply {
            found.forEach { (id, device) -> put(JSONObject().put("id", id).put("name", device.name).put("address", device.address.hostAddress)) }
        }.toString()
    }

    @ReactMethod fun cast(id: String, source: String, mime: String, title: String, local: Boolean, promise: Promise) = run(promise) {
        val device = devices[id] ?: throw IOException("请重新搜索电视。")
        check(active == null) { "请先停止当前投屏。" }
        val server = if (local) LocalMedia(context, device.address, Uri.parse(source)) else null
        val url = server?.url ?: source
        val contentType = server?.mime ?: mime
        val video = contentType.startsWith("video/")
        try {
            check(video || contentType.startsWith("image/")) { "此文件格式无法投屏。" }
            val type = if (video) "object.item.videoItem" else "object.item.imageItem.photo"
            val didl = """<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${escape(title)}</dc:title><upnp:class>$type</upnp:class><res protocolInfo="http-get:*:${escape(contentType)}:DLNA.ORG_OP=01">${escape(url)}</res></item></DIDL-Lite>"""
            soap(device, "SetAVTransportURI", "<CurrentURI>${escape(url)}</CurrentURI><CurrentURIMetaData>${escape(didl)}</CurrentURIMetaData>")
            if (video) soap(device, "Play", "<Speed>1</Speed>") else runCatching { soap(device, "Play", "<Speed>1</Speed>") }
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
            var control: String? = null
            var serviceDepth = -1
            var matching = false
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType == XmlPullParser.START_TAG) when (xml.name) {
                    "friendlyName" -> name = xml.nextText().take(100)
                    "service" -> { serviceDepth = xml.depth; matching = false; control = null }
                    "serviceType" -> if (serviceDepth >= 0) matching = xml.nextText().startsWith("urn:schemas-upnp-org:service:AVTransport:")
                    "controlURL" -> if (serviceDepth >= 0) control = xml.nextText()
                }
                if (xml.eventType == XmlPullParser.END_TAG && xml.name == "service" && xml.depth == serviceDepth) {
                    if (matching && !control.isNullOrBlank()) {
                        val endpoint = URL(url, control)
                        samePeer(endpoint, peer)
                        return Device(peer, endpoint, name)
                    }
                    serviceDepth = -1
                }
            }
            return null
        } finally { http.disconnect() }
    }

    private fun soap(device: Device, action: String, args: String = "") {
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
            if (http.responseCode !in 200..299) throw IOException("电视未接受投屏指令，请检查电视状态和文件格式。")
        } finally { http.disconnect() }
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
