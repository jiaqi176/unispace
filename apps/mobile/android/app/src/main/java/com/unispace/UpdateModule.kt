package com.unispace

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class UpdatePackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(UpdateModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class UpdateModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "UnispaceUpdate"

    private val worker = Executors.newSingleThreadExecutor()
    private val prefs get() = context.getSharedPreferences("unispace_updates", 0)
    private val storage = File(context.cacheDir, "updates").apply { mkdirs() }
    private val client = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    @Suppress("DEPRECATION")
    @ReactMethod
    fun versionInfo(promise: Promise) {
        try {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode.toInt() else info.versionCode
            promise.resolve(Arguments.createMap().apply {
                putString("versionName", info.versionName ?: "")
                putInt("versionCode", code)
            })
        } catch (error: Exception) {
            promise.reject("VERSION", "无法读取应用版本。", error)
        }
    }

    @ReactMethod
    fun dismissedVersionCode(promise: Promise) {
        promise.resolve(prefs.getInt("dismissed_version_code", 0))
    }

    @ReactMethod
    fun dismiss(versionCode: Int, promise: Promise) {
        promise.resolve(prefs.edit().putInt("dismissed_version_code", versionCode).commit())
    }

    @ReactMethod
    fun canInstallPackages(promise: Promise) {
        promise.resolve(
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) true
            else context.packageManager.canRequestPackageInstalls()
        )
    }

    @ReactMethod
    fun openInstallPermissionSettings(promise: Promise) {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("SETTINGS", "无法打开安装权限设置。", error)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required by NativeEventEmitter; progress is pushed via DeviceEventEmitter.
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required by NativeEventEmitter.
    }

    @ReactMethod
    fun downloadAndInstall(url: String, promise: Promise) {
        worker.execute {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                    promise.reject("INSTALL_PERMISSION", "请先允许安装未知应用。")
                    return@execute
                }
                if (!url.startsWith("https://")) {
                    promise.reject("URL", "更新地址无效。")
                    return@execute
                }
                val apk = File(storage, "unispace-update.apk")
                if (apk.exists() && !apk.delete()) throw IOException("无法清理旧的更新包。")
                client.newCall(Request.Builder().url(url).get().build()).execute().use { response ->
                    if (!response.isSuccessful) throw IOException("下载更新失败（${response.code}）。")
                    val body = response.body ?: throw IOException("没有收到更新包内容。")
                    val total = body.contentLength()
                    var written = 0L
                    var lastEmit = 0
                    apk.outputStream().use { output ->
                        body.byteStream().use { input ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) break
                                output.write(buffer, 0, read)
                                written += read
                                if (total > 0) {
                                    val percent = ((written * 100) / total).toInt().coerceIn(0, 100)
                                    if (percent >= lastEmit + 5 || percent == 100) {
                                        lastEmit = percent
                                        emitProgress(percent)
                                    }
                                }
                            }
                        }
                    }
                    if (written <= 0L) throw IOException("更新包为空。")
                }
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
                val intent = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val resolvers = context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
                for (resolve in resolvers) {
                    context.grantUriPermission(
                        resolve.activityInfo.packageName,
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION,
                    )
                }
                context.startActivity(intent)
                promise.resolve(null)
            } catch (error: Exception) {
                promise.reject("UPDATE", error.message ?: "下载或安装更新失败。", error)
            }
        }
    }

    private fun emitProgress(percent: Int) {
        if (!context.hasActiveReactInstance()) return
        context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("unispaceUpdateProgress", percent)
    }

    override fun invalidate() {
        worker.shutdownNow()
        super.invalidate()
    }
}
