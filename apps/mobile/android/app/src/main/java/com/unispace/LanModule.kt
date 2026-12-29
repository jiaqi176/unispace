package com.unispace

import android.content.Context
import android.net.ConnectivityManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import java.net.*
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class LanPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(LanModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class LanModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()
    private val discoveryWorker = Executors.newSingleThreadExecutor()
    override fun getName() = "UnispaceLan"

    private fun eligible(ip: InetAddress?): Boolean = ip is Inet4Address && ip.isSiteLocalAddress

    @ReactMethod
    fun resolveHost(host: String, promise: Promise) {
        worker.execute {
            try {
                val address = InetAddress.getAllByName(host).firstOrNull(::eligible)
                    ?: throw IllegalArgumentException("请选择局域网地址。")
                promise.resolve(address.hostAddress)
            } catch (e: Exception) { promise.reject("LOCAL_ADDRESS", "找不到局域网电脑。", e) }
        }
    }

    @ReactMethod
    fun discover(promise: Promise) {
        discoveryWorker.execute {
            val found = ConcurrentHashMap<String, JSONObject>()
            val firstReply = AtomicLong(0)
            fun record(id: String, name: String, ip: InetAddress, port: Int) {
                if (id.isBlank() || name.isBlank()) return
                found.putIfAbsent(id, JSONObject().put("id", id).put("name", name).put("host", ip.hostAddress).put("port", port))
                firstReply.compareAndSet(0, android.os.SystemClock.elapsedRealtime())
            }
            val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val lock = wifi.createMulticastLock("Unispace").apply { setReferenceCounted(false) }
            val discovery = object : NsdManager.DiscoveryListener {
                override fun onDiscoveryStarted(type: String) = Unit
                override fun onDiscoveryStopped(type: String) = Unit
                override fun onStartDiscoveryFailed(type: String, code: Int) = Unit
                override fun onStopDiscoveryFailed(type: String, code: Int) = Unit
                override fun onServiceLost(service: NsdServiceInfo) = Unit
                @Suppress("DEPRECATION")
                override fun onServiceFound(service: NsdServiceInfo) {
                    runCatching { nsd.resolveService(service, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, code: Int) = Unit
                        override fun onServiceResolved(info: NsdServiceInfo) {
                            val ip = info.host
                            val id = info.attributes["id"]?.toString(Charsets.UTF_8) ?: return
                            if (!eligible(ip) || info.port !in 1..65535 || info.attributes["proto"]?.toString(Charsets.UTF_8) != "1") return
                            val name = info.attributes["name"]?.toString(Charsets.UTF_8) ?: info.serviceName
                            record(id, name, ip ?: return, info.port)
                        }
                    }) }
                }
            }
            try {
                runCatching { lock.acquire() }
                runCatching { nsd.discoverServices("_Unispace._tcp.", NsdManager.PROTOCOL_DNS_SD, discovery) }
                DatagramSocket().use { socket ->
                    socket.broadcast = true
                    val query = "Unispace_DISCOVER_V1".toByteArray()
                    val routes = linkedSetOf(InetAddress.getByName("255.255.255.255"))
                    NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.forEach { adapter ->
                        adapter.interfaceAddresses.forEach { address -> address.broadcast?.let(routes::add) }
                    }
                    fun broadcast() {
                        routes.forEach { route -> runCatching { socket.send(DatagramPacket(query, query.size, route, 47823)) } }
                    }
                    val start = android.os.SystemClock.elapsedRealtime()
                    val until = start + 2500
                    var retried = false
                    broadcast()
                    socket.soTimeout = 100
                    while (true) {
                        val now = android.os.SystemClock.elapsedRealtime()
                        val first = firstReply.get()
                        if (now >= until || (first != 0L && now - first >= 350)) break
                        if (!retried && first == 0L && now - start >= 600) {
                            broadcast()
                            retried = true
                        }
                        val packet = DatagramPacket(ByteArray(1024), 1024)
                        try { socket.receive(packet) } catch (_: SocketTimeoutException) { continue }
                        if (!eligible(packet.address)) continue
                        runCatching {
                            val reply = JSONObject(String(packet.data, 0, packet.length, Charsets.UTF_8))
                            val id = reply.getString("id")
                            if (reply.getInt("proto") == 1 && reply.getInt("port") in 1..65535) {
                                record(id, reply.getString("name"), packet.address, reply.getInt("port"))
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                // mDNS results remain usable if the broadcast socket is unavailable.
            } finally {
                runCatching { nsd.stopServiceDiscovery(discovery) }
                if (lock.isHeld) lock.release()
            }
            val array = Arguments.createArray()
            found.values.forEach { item -> array.pushMap(Arguments.createMap().apply {
                putString("id", item.getString("id")); putString("name", item.getString("name"))
                putString("host", item.getString("host")); putInt("port", item.getInt("port"))
            }) }
            promise.resolve(array)
        }
    }

    private val preferences get() = context.getSharedPreferences("trusted_hosts", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val alias = "UnispaceTrustedHosts"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    @ReactMethod
    fun remember(value: String, promise: Promise) {
        worker.execute {
            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                val encoded = Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()), Base64.NO_WRAP)
                check(preferences.edit().putString("connection", encoded).commit())
                promise.resolve(null)
            } catch (e: Exception) { promise.reject("STORAGE", "无法保存设备信任。", e) }
        }
    }
    @ReactMethod
    fun recall(promise: Promise) {
        worker.execute {
            try {
                val value = preferences.getString("connection", null)
                if (value == null) { promise.resolve(null); return@execute }
                val bytes = Base64.decode(value, Base64.NO_WRAP)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0,12)))
                promise.resolve(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8))
            } catch (e: Exception) { promise.reject("STORAGE", "无法读取设备信任。", e) }
        }
    }
    @ReactMethod
    fun forget(promise: Promise) { promise.resolve(preferences.edit().remove("connection").commit()) }
    private val devicePreferences get() = context.getSharedPreferences("device", Context.MODE_PRIVATE)
    @ReactMethod
    fun deviceName(promise: Promise) {
        promise.resolve(devicePreferences.getString("device_name", null) ?: android.os.Build.MODEL)
    }
    @ReactMethod
    fun setDeviceName(name: String, promise: Promise) {
        val editor = devicePreferences.edit()
        val trimmed = name.trim()
        if (trimmed.isEmpty()) editor.remove("device_name") else editor.putString("device_name", trimmed)
        promise.resolve(editor.commit())
    }
    @Suppress("DEPRECATION")
    @ReactMethod
    fun appVersion(promise: Promise) {
        try {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            promise.resolve(info.versionName ?: "")
        } catch (_: Exception) { promise.resolve("") }
    }

    private fun ipv4(value: Int): String =
        "${value and 0xff}.${value shr 8 and 0xff}.${value shr 16 and 0xff}.${value shr 24 and 0xff}"

    private fun wifiInfo(): Pair<String, String> {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        val info = runCatching { wifi.connectionInfo }.getOrNull()
        val raw = info?.ssid ?: ""
        val ssid = raw.trim('"').takeIf { it.isNotBlank() && it != "<unknown ssid>" } ?: ""
        val ip = info?.ipAddress?.takeIf { it != 0 }?.let(::ipv4) ?: ""
        return ssid to ip
    }

    private fun localIpv4(): Pair<String, Int> = runCatching {
        val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val properties = manager.getLinkProperties(manager.activeNetwork) ?: return@runCatching ("" to 24)
        val link = properties.linkAddresses.firstOrNull { it.address is Inet4Address } ?: return@runCatching ("" to 24)
        link.address.hostAddress.orEmpty() to (link.prefixLength.takeIf { it in 1..32 } ?: 24)
    }.getOrDefault("" to 24)

    @ReactMethod
    fun networkInfo(promise: Promise) {
        worker.execute {
            try {
                val (ssid, wifiIp) = runCatching { wifiInfo() }.getOrDefault("" to "")
                val (linkIp, prefix) = localIpv4()
                val localIp = linkIp.ifEmpty { wifiIp }
                promise.resolve(Arguments.createMap().apply {
                    putString("ssid", ssid)
                    putString("localIp", localIp)
                    putInt("prefixLength", prefix)
                    putBoolean("wifi", localIp.isNotEmpty())
                })
            } catch (e: Exception) { promise.reject("NETWORK", "无法读取网络信息。", e) }
        }
    }

    @ReactMethod
    fun diagnose(host: String, port: Int, timeoutMs: Int, promise: Promise) {
        worker.execute {
            val started = System.nanoTime()
            var reachable = false
            var error = ""
            try {
                val socket = Socket()
                socket.connect(InetSocketAddress(host, port), timeoutMs.coerceIn(500, 5000))
                socket.close()
                reachable = true
            } catch (e: Exception) {
                error = e.message?.takeIf { it.isNotBlank() } ?: "无法连接此端口。"
            }
            val latency = ((System.nanoTime() - started) / 1_000_000).toInt()
            val (ssid, wifiIp) = runCatching { wifiInfo() }.getOrDefault("" to "")
            val (linkIp, prefix) = localIpv4()
            val localIp = linkIp.ifEmpty { wifiIp }
            val same = runCatching {
                require(localIp.isNotEmpty())
                val local = InetAddress.getByName(localIp) as Inet4Address
                val target = InetAddress.getByName(host) as Inet4Address
                val mask = if (prefix == 0) 0 else (-1 shl (32 - prefix))
                (ByteBuffer.wrap(local.address).int and mask) == (ByteBuffer.wrap(target.address).int and mask)
            }.getOrDefault(false)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("reachable", reachable)
                putInt("latencyMs", latency)
                putString("error", error)
                putString("ssid", ssid)
                putString("localIp", localIp)
                putBoolean("sameSubnet", same)
            })
        }
    }

    private fun certificateFingerprint(host: String, port: Int): String {
        val trustAll = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit
            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
        val ssl = SSLContext.getInstance("TLS")
        ssl.init(null, arrayOf(trustAll), SecureRandom())
        (ssl.socketFactory.createSocket(host, port) as SSLSocket).use { socket ->
            socket.soTimeout = 5000
            socket.startHandshake()
            val cert = socket.session.peerCertificates.first() as X509Certificate
            return MessageDigest.getInstance("SHA-256").digest(cert.encoded)
                .joinToString(":") { "%02X".format(it) }
        }
    }

    @ReactMethod
    fun trustCertificate(serverId: String, host: String, port: Int, fingerprint: String, promise: Promise) {
        worker.execute {
            try {
                val expected = fingerprint.replace(":", "").trim().uppercase()
                val actual = certificateFingerprint(host, port).replace(":", "")
                check(actual == expected) { "证书指纹与电脑端显示不一致，请确认连接的是正确的电脑。" }
                val store = context.getSharedPreferences("trusted_certificates", Context.MODE_PRIVATE)
                check(store.edit().putString(serverId, expected).commit())
                promise.resolve(actual)
            } catch (e: Exception) {
                promise.reject("CERTIFICATE", e.message ?: "无法验证电脑证书。", e)
            }
        }
    }

    @ReactMethod
    fun trustedCertificate(serverId: String, promise: Promise) {
        promise.resolve(context.getSharedPreferences("trusted_certificates", Context.MODE_PRIVATE).getString(serverId, null))
    }
}