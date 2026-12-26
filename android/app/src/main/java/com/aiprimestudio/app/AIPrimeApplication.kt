package com.aiprimestudio.app

import android.app.Application
import com.aiprimestudio.app.data.security.AppCheckManager

/**
 * Process-level Application entry point.
 * Ensures Firebase App Check (Play Integrity) is installed before any Activity,
 * Firebase Auth instance, or OkHttp API client executes.
 */
class AIPrimeApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        AppCheckManager.initialize(this)
    }
}
