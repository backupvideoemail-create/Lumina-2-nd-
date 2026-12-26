package com.aiprimestudio.app.data.security

import android.content.Context
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Central Android Firebase App Check manager using the official Play Integrity provider.
 *
 * Security invariants:
 * - Initializes PlayIntegrityAppCheckProviderFactory before Firebase Auth or backend API usage.
 * - Never embeds hardcoded tokens, fake tokens, or debug App Check providers in Release builds.
 * - Obtains and refreshes genuine cryptographic tokens via FirebaseAppCheck SDK and attaches
 *   them via the central OkHttp interceptor as `X-Firebase-AppCheck`.
 * - Fails safely to null when google-services.json or Play Integrity is unavailable so the
 *   server enforces fail-closed HTTP 403 without any client-side bypass.
 */
object AppCheckManager {
    private const val TAG = "AppCheckManager"
    const val HEADER_NAME = "X-Firebase-AppCheck"
    private const val TOKEN_TIMEOUT_SECONDS = 6L

    private val initialized = AtomicBoolean(false)

    @Volatile
    private var appCheckInstance: FirebaseAppCheck? = null

    /**
     * Idempotent initializer — safe to call from Application.onCreate(), MainActivity.onCreate(),
     * and AuthManager before FirebaseAuth.getInstance().
     */
    fun initialize(context: Context): Boolean {
        if (initialized.get() && appCheckInstance != null) {
            return true
        }
        synchronized(this) {
            if (initialized.get() && appCheckInstance != null) {
                return true
            }
            return try {
                val appContext = context.applicationContext ?: context
                val firebaseApp = if (FirebaseApp.getApps(appContext).isEmpty()) {
                    FirebaseApp.initializeApp(appContext)
                } else {
                    FirebaseApp.getInstance()
                }
                if (firebaseApp == null) {
                    Log.w(TAG, "FirebaseApp unavailable (google-services.json missing); App Check not initialized.")
                    return false
                }

                val instance = FirebaseAppCheck.getInstance(firebaseApp)
                instance.installAppCheckProviderFactory(
                    PlayIntegrityAppCheckProviderFactory.getInstance()
                )
                instance.setTokenAutoRefreshEnabled(true)
                appCheckInstance = instance
                initialized.set(true)
                true
            } catch (e: Exception) {
                Log.w(TAG, "App Check Play Integrity initialization deferred: ${e.message}")
                false
            }
        }
    }

    /**
     * Blocking token fetch intended strictly for OkHttp background interceptor threads.
     * Uses Firebase's cached/auto-refreshed token by default; passes forceRefresh=true only
     * on explicit server-rejected token retry.
     */
    fun getTokenBlocking(forceRefresh: Boolean = false): String? {
        val instance = appCheckInstance ?: return null
        return try {
            val result = Tasks.await(
                instance.getAppCheckToken(forceRefresh),
                TOKEN_TIMEOUT_SECONDS,
                TimeUnit.SECONDS
            )
            result.token.takeIf { it.isNotBlank() }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to retrieve Play Integrity App Check token (forceRefresh=$forceRefresh): ${e.message}")
            null
        }
    }

    fun isInitialized(): Boolean = initialized.get() && appCheckInstance != null
}
