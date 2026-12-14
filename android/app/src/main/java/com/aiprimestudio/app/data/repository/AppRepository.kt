package com.aiprimestudio.app.data.repository

import android.content.Context
import com.aiprimestudio.app.data.api.ApiException
import com.aiprimestudio.app.data.api.ApiService
import com.aiprimestudio.app.data.model.*
import com.aiprimestudio.app.data.security.SecureTokenManager
import com.google.gson.Gson
import com.google.gson.JsonParser
import com.google.gson.JsonSyntaxException
import com.google.gson.stream.MalformedJsonException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import retrofit2.Response
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class AppRepository(
    context: Context? = null,
    private val apiService: ApiService = ApiService.create()
) {
    private val prefs = context?.getSharedPreferences("ai_prime_auth_session", Context.MODE_PRIVATE)
    private val secureTokenManager = SecureTokenManager()
    private val gson = Gson()

    private val _currentUser = MutableStateFlow<UserProfile?>(null)
    val currentUser: StateFlow<UserProfile?> = _currentUser.asStateFlow()

    private val _currentWallet = MutableStateFlow<Wallet?>(null)
    val currentWallet: StateFlow<Wallet?> = _currentWallet.asStateFlow()

    private val _currentSubscription = MutableStateFlow<UserSubscription?>(null)
    val currentSubscription: StateFlow<UserSubscription?> = _currentSubscription.asStateFlow()

    private val _token = MutableStateFlow<String?>(null)
    val token: StateFlow<String?> = _token.asStateFlow()

    private val _aiAvatarGate = MutableStateFlow(AiAvatarGateStateResponse())
    val aiAvatarGate: StateFlow<AiAvatarGateStateResponse> = _aiAvatarGate.asStateFlow()

    private val _avatarProfiles = MutableStateFlow<List<AiAvatarProfileDto>>(emptyList())
    val avatarProfiles: StateFlow<List<AiAvatarProfileDto>> = _avatarProfiles.asStateFlow()

    init {
        // Restore cached session on startup for instant, flicker-free app relaunch
        prefs?.getString("encrypted_auth_token", null)?.let { encToken ->
            val decrypted = secureTokenManager.decryptToken(encToken)
            if (decrypted != null) {
                _token.value = decrypted
            }
        }
        prefs?.getString("user_profile_json", null)?.let { userJson ->
            try {
                _currentUser.value = gson.fromJson(userJson, UserProfile::class.java)
            } catch (_: Exception) {}
        }
        prefs?.getString("wallet_json", null)?.let { walletJson ->
            try {
                _currentWallet.value = gson.fromJson(walletJson, Wallet::class.java)
            } catch (_: Exception) {}
        }
        prefs?.getString("subscription_json", null)?.let { subJson ->
            try {
                _currentSubscription.value = gson.fromJson(subJson, UserSubscription::class.java)
            } catch (_: Exception) {}
        }
    }

    /**
     * Formats network and parsing exceptions into safe, user-friendly explanations.
     * Prevents raw stack traces or leaked internal tokens.
     */
    private fun formatSafeException(e: Throwable): String {
        return when (e) {
            is UnknownHostException -> "Network error: Unable to resolve server address. Check your internet connection or backend URL."
            is ConnectException -> "Network error: Failed to connect to server. Server may be offline or unreachable."
            is SocketTimeoutException -> "Network error: Server request timed out. Please try again."
            is MalformedJsonException, is JsonSyntaxException ->
                "Data error: Server returned unexpected or invalid data format instead of valid JSON."
            is ApiException -> e.message ?: "HTTP ${e.httpCode} error"
            else -> e.message?.takeIf { it.isNotBlank() } ?: "An unexpected error occurred"
        }
    }

    /**
     * Safely extracts the error message from a non-2xx HTTP response body without crashing or leaking secrets.
     */
    private fun extractErrorMessage(response: Response<*>): String {
        val code = response.code()
        val rawMsg = response.message()
        val errBody = try {
            response.errorBody()?.string()
        } catch (_: Exception) {
            null
        }

        if (!errBody.isNullOrBlank()) {
            try {
                val json = JsonParser.parseString(errBody).asJsonObject
                val err = json.get("error")?.asString ?: json.get("message")?.asString
                if (!err.isNullOrBlank()) {
                    return "HTTP $code: $err"
                }
            } catch (_: Exception) {
                if (errBody.contains("<html", ignoreCase = true) || errBody.contains("<!doctype", ignoreCase = true)) {
                    return "HTTP $code: Backend returned an HTML error page."
                }
            }
        }

        val safeText = when (code) {
            400 -> "Bad Request"
            401 -> "Authentication required"
            403 -> "Access forbidden"
            404 -> "Endpoint not found"
            429 -> "Rate limit exceeded. Please wait a moment."
            500 -> "Internal server error"
            502 -> "Bad Gateway (Server unreachable)"
            503 -> "Service temporarily unavailable"
            else -> rawMsg.ifBlank { "Request failed" }
        }
        return "HTTP $code: $safeText"
    }

    suspend fun loginWithFirebaseSession(
        firebaseIdToken: String,
        name: String? = null,
        avatar: String? = null
    ): Result<UserProfile> {
        return try {
            val req = FirebaseSessionRequest(
                idToken = firebaseIdToken,
                name = name,
                avatar = avatar
            )
            val response = apiService.authenticateFirebaseSession(req)
            if (response.isSuccessful && response.body() != null) {
                val body = response.body()!!
                if (body.success && body.token != null) {
                    val user = body.user
                    if (user == null || user.id.isBlank()) {
                        return Result.failure(Exception("Authentication succeeded but backend returned no valid user profile"))
                    }

                    _token.value = body.token
                    _currentUser.value = user
                    _currentWallet.value = body.wallet
                    _currentSubscription.value = body.subscription

                    // Encrypt bearer token with Android Keystore hardware key before persisting
                    val encryptedToken = secureTokenManager.encryptToken(body.token)
                    prefs?.edit()?.apply {
                        if (encryptedToken != null) {
                            putString("encrypted_auth_token", encryptedToken)
                        }
                        remove("auth_token") // Purge any legacy unencrypted token key
                        putString("user_profile_json", gson.toJson(user))
                        putString("wallet_json", gson.toJson(body.wallet))
                        putString("subscription_json", gson.toJson(body.subscription))
                        apply()
                    }

                    Result.success(user)
                } else {
                    Result.failure(Exception(body.error ?: body.message ?: "Firebase authentication failed on backend"))
                }
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty authentication response from backend"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun refreshProfile(): Result<MeResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Not signed in"))
        return try {
            val response = apiService.getAuthMe("Bearer $currentToken")
            if (response.isSuccessful && response.body() != null) {
                val me = response.body()!!
                if (me.user != null) {
                    _currentUser.value = me.user
                }
                if (me.wallet != null) {
                    _currentWallet.value = me.wallet
                }
                _currentSubscription.value = me.activeSubscription
                Result.success(me)
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty profile response from server"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun fetchTemplates(): Result<List<TemplateItem>> {
        return try {
            val response = apiService.getTemplates()
            if (response.isSuccessful && response.body() != null) {
                val templatesList = response.body()!!.templates
                Result.success(templatesList)
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Server returned an empty template catalog"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun uploadMedia(mediaBase64: String, filename: String = "upload.jpg"): Result<UploadMediaResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required to upload media"))
        return try {
            val req = UploadMediaRequest(mediaBase64 = mediaBase64, filename = filename)
            val response = apiService.uploadMedia("Bearer $currentToken", req)
            if (response.isSuccessful && response.body() != null) {
                val body = response.body()!!
                if (body.success && (body.url != null || body.fileId != null)) {
                    Result.success(body)
                } else {
                    Result.failure(Exception(body.error ?: "Media upload rejected by server"))
                }
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty response from upload endpoint"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    class PlayVerificationException(
        message: String,
        val retryable: Boolean = false,
        val acknowledgementPending: Boolean = false,
        val consumptionPending: Boolean = false,
        val reconciliationRequired: Boolean = false
    ) : Exception(message)

    suspend fun createGeneration(
        templateId: String,
        inputMediaUrl: String,
        customPrompt: String? = null,
        likenessConsentAccepted: Boolean? = null
    ): Result<CreateGenerationResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required to create generation"))
        return try {
            val req = CreateGenerationRequest(
                templateId = templateId,
                inputMediaUrl = inputMediaUrl,
                customPrompt = customPrompt,
                likenessConsentAccepted = if (likenessConsentAccepted == true) true else null
            )
            val response = apiService.createGeneration("Bearer $currentToken", req)
            if (response.isSuccessful && response.body() != null) {
                val body = response.body()!!
                if (body.generation != null) {
                    refreshProfile()
                    Result.success(body)
                } else {
                    Result.failure(Exception(body.error ?: "Generation job rejected by server"))
                }
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty generation response from server"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun getGenerationStatus(generationId: String): Result<GenerationStatusResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required"))
        return try {
            val response = apiService.getGenerationStatus("Bearer $currentToken", generationId)
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!)
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty status response from server"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun deleteAccount(): Result<Unit> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required to delete account"))
        return try {
            val response = apiService.deleteAccount("Bearer $currentToken")
            if (response.isSuccessful) {
                logout()
                Result.success(Unit)
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun reportContent(
        generationId: String? = null,
        templateId: String? = null,
        reason: String,
        details: String? = null
    ): Result<String> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required to submit safety report"))
        return try {
            val req = ReportRequest(
                generationId = generationId,
                templateId = templateId,
                reason = reason,
                details = details
            )
            val response = apiService.reportContent("Bearer $currentToken", req)
            if (response.isSuccessful && response.body() != null) {
                val body = response.body()!!
                if (body.success) {
                    Result.success(body.reportId ?: "Report received")
                } else {
                    Result.failure(Exception(body.error ?: body.message ?: "Report could not be processed"))
                }
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty response from report endpoint"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun verifyGooglePlayPurchase(
        productId: String,
        purchaseToken: String,
        orderId: String? = null
    ): Result<GooglePlayVerifyResponse> {
        val currentToken = _token.value ?: return Result.failure(
            PlayVerificationException("Sign in with Google first to verify purchase", retryable = true)
        )
        return try {
            val req = GooglePlayVerifyRequest(
                productId = productId,
                purchaseToken = purchaseToken,
                orderId = orderId
            )
            val response = apiService.verifyGooglePlayPurchase("Bearer $currentToken", req)
            if (response.isSuccessful && response.body() != null) {
                val result = response.body()!!
                // Strict non-implicit contract: never accept success=true alone or missing verified field
                if (result.success == true && result.verified == true) {
                    refreshProfile()
                    Result.success(result)
                } else {
                    val msg = result.error
                        ?: if (result.success == true && result.verified != true) {
                            "Server verification response missing explicit verified confirmation."
                        } else {
                            result.message ?: "Verification rejected"
                        }
                    Result.failure(
                        PlayVerificationException(
                            message = msg,
                            retryable = result.retryable == true ||
                                result.acknowledgementPending == true ||
                                result.consumptionPending == true,
                            acknowledgementPending = result.acknowledgementPending == true,
                            consumptionPending = result.consumptionPending == true,
                            reconciliationRequired = result.reconciliationRequired == true
                        )
                    )
                }
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(PlayVerificationException("HTTP ${response.code()}: Empty verification response from server", retryable = true))
            } else {
                val errBodyStr = try { response.errorBody()?.string() } catch (_: Exception) { null }
                var retryable = response.code() >= 500
                var ackPending = false
                var consumePending = false
                var reconciliationReq = false
                var parsedMsg: String? = null
                if (!errBodyStr.isNullOrBlank()) {
                    try {
                        val json = JsonParser.parseString(errBodyStr).asJsonObject
                        parsedMsg = json.get("error")?.takeIf { !it.isJsonNull }?.asString
                        if (json.has("retryable") && !json.get("retryable").isJsonNull) {
                            retryable = json.get("retryable").asBoolean
                        }
                        if (json.has("acknowledgementPending") && !json.get("acknowledgementPending").isJsonNull) {
                            ackPending = json.get("acknowledgementPending").asBoolean
                        }
                        if (json.has("consumptionPending") && !json.get("consumptionPending").isJsonNull) {
                            consumePending = json.get("consumptionPending").asBoolean
                        }
                        if (json.has("reconciliationRequired") && !json.get("reconciliationRequired").isJsonNull) {
                            reconciliationReq = json.get("reconciliationRequired").asBoolean
                        }
                    } catch (_: Exception) {}
                }
                val finalMessage = parsedMsg?.let { "HTTP ${response.code()}: $it" }
                    ?: "HTTP ${response.code()}: Verification request failed"
                Result.failure(
                    PlayVerificationException(
                        message = finalMessage,
                        retryable = retryable,
                        acknowledgementPending = ackPending,
                        consumptionPending = consumePending,
                        reconciliationRequired = reconciliationReq
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(PlayVerificationException(formatSafeException(e), retryable = true))
        }
    }

    suspend fun fetchMyCreations(): Result<List<GenerationItem>> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required to view creations"))
        return try {
            val response = apiService.getGenerations("Bearer $currentToken")
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!.generations)
            } else if (response.isSuccessful && response.body() == null) {
                Result.failure(Exception("HTTP ${response.code()}: Empty creations response from server"))
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    class AiAvatarApiException(
        message: String,
        val httpCode: Int = 0,
        val errorCode: String? = null,
        val priceIncrease: AiAvatarPriceIncreaseDto? = null,
        val requiredCredits: Int? = null,
        val currentBalance: Int? = null,
        val refunded: Boolean = false,
        val refundStatus: String? = null,
        val submissionUnknown: Boolean = false,
        val generation: AiAvatarGenerationDto? = null
    ) : Exception(message)

    suspend fun fetchAiAvatarFeatures(): Result<AiAvatarGateStateResponse> {
        return try {
            val response = apiService.getAiAvatarFeatures()
            if (response.isSuccessful && response.body() != null) {
                val gate = response.body()!!
                _aiAvatarGate.value = gate
                Result.success(gate)
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun fetchAvatarProfiles(): Result<AiAvatarProfilesResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to view Avatar Profiles"))
        return try {
            val response = apiService.getAvatarProfiles("Bearer $currentToken")
            if (response.isSuccessful && response.body() != null) {
                val body = response.body()!!
                _avatarProfiles.value = body.profiles
                Result.success(body)
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun createAvatarProfile(request: CreateAvatarProfileRequest): Result<AiAvatarProfileDto> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to save an Avatar Profile"))
        return try {
            val response = apiService.createAvatarProfile("Bearer $currentToken", request)
            if (response.isSuccessful && response.body()?.profile != null) {
                val saved = response.body()!!.profile!!
                _avatarProfiles.value = listOf(saved) + _avatarProfiles.value.filterNot { it.id == saved.id }
                Result.success(saved)
            } else {
                val errBody = try { response.errorBody()?.string() } catch (_: Exception) { null }
                val parsed = errBody?.let {
                    try { gson.fromJson(it, AiAvatarProfileMutationResponse::class.java) } catch (_: Exception) { null }
                }
                val msg = parsed?.error ?: response.body()?.error ?: extractErrorMessage(response)
                Result.failure(AiAvatarApiException(msg, httpCode = response.code(), errorCode = parsed?.code ?: response.body()?.code))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun updateAvatarProfile(profileId: String, request: UpdateAvatarProfileRequest): Result<AiAvatarProfileDto> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to update Avatar Profile"))
        return try {
            val response = apiService.updateAvatarProfile("Bearer $currentToken", profileId, request)
            if (response.isSuccessful && response.body()?.profile != null) {
                val updated = response.body()!!.profile!!
                _avatarProfiles.value = _avatarProfiles.value.map { if (it.id == updated.id) updated else it }
                Result.success(updated)
            } else {
                val errBody = try { response.errorBody()?.string() } catch (_: Exception) { null }
                val parsed = errBody?.let {
                    try { gson.fromJson(it, AiAvatarProfileMutationResponse::class.java) } catch (_: Exception) { null }
                }
                val msg = parsed?.error ?: response.body()?.error ?: extractErrorMessage(response)
                Result.failure(AiAvatarApiException(msg, httpCode = response.code(), errorCode = parsed?.code ?: response.body()?.code))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun deleteAvatarProfile(profileId: String): Result<DeleteAvatarProfileResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to delete Avatar Profile"))
        return try {
            val response = apiService.deleteAvatarProfile("Bearer $currentToken", profileId)
            if (response.isSuccessful && response.body()?.success == true) {
                _avatarProfiles.value = _avatarProfiles.value.filterNot { it.id == profileId }
                Result.success(response.body()!!)
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun quoteAiAvatarModeA(request: AiAvatarQuoteRequest): Result<AiAvatarQuoteDto> =
        quoteAiAvatar(request.copy(mode = "lip_sync"))

    suspend fun quoteAiAvatarModeB(request: AiAvatarQuoteRequest): Result<AiAvatarQuoteDto> =
        quoteAiAvatar(request.copy(mode = "speak_script"))

    suspend fun quoteAiAvatar(request: AiAvatarQuoteRequest): Result<AiAvatarQuoteDto> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to preview live pricing"))
        return try {
            val response = apiService.quoteAiAvatar("Bearer $currentToken", request)
            if (response.isSuccessful && response.body()?.quote != null) {
                Result.success(response.body()!!.quote!!)
            } else {
                val errBody = try { response.errorBody()?.string() } catch (_: Exception) { null }
                val parsed = errBody?.let {
                    try { gson.fromJson(it, AiAvatarQuoteResponse::class.java) } catch (_: Exception) { null }
                }
                val msg = parsed?.error ?: response.body()?.error ?: extractErrorMessage(response)
                Result.failure(
                    AiAvatarApiException(
                        message = msg,
                        httpCode = response.code(),
                        errorCode = parsed?.code ?: response.body()?.code
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    suspend fun generateAiAvatarModeA(request: AiAvatarGenerateRequest): Result<AiAvatarGenerateResponse> =
        generateAiAvatar(request.copy(mode = "lip_sync"))

    suspend fun generateAiAvatarModeB(request: AiAvatarGenerateRequest): Result<AiAvatarGenerateResponse> =
        generateAiAvatar(request.copy(mode = "speak_script"))

    suspend fun generateAiAvatar(request: AiAvatarGenerateRequest): Result<AiAvatarGenerateResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in with Google to generate Avatar video"))
        return try {
            val response = apiService.generateAiAvatar("Bearer $currentToken", request)
            if (response.isSuccessful && response.body()?.generation != null) {
                val body = response.body()!!
                body.remainingCredits?.let { rem ->
                    _currentWallet.value = (_currentWallet.value ?: Wallet(userId = _currentUser.value?.id ?: "")).copy(balance = rem)
                }
                refreshProfile()
                Result.success(body)
            } else {
                val errBody = try { response.errorBody()?.string() } catch (_: Exception) { null }
                val parsed = errBody?.let {
                    try { gson.fromJson(it, AiAvatarGenerateResponse::class.java) } catch (_: Exception) { null }
                } ?: response.body()

                parsed?.remainingCredits?.let { rem ->
                    _currentWallet.value = (_currentWallet.value ?: Wallet(userId = _currentUser.value?.id ?: "")).copy(balance = rem)
                }
                if (parsed?.refunded == true || parsed?.generation != null) {
                    refreshProfile()
                }
                val msg = parsed?.error ?: parsed?.message ?: extractErrorMessage(response)
                Result.failure(
                    AiAvatarApiException(
                        message = msg,
                        httpCode = response.code(),
                        errorCode = parsed?.code,
                        priceIncrease = parsed?.priceIncrease,
                        requiredCredits = parsed?.requiredCredits,
                        currentBalance = parsed?.currentBalance,
                        refunded = parsed?.refunded == true,
                        refundStatus = parsed?.refundStatus ?: parsed?.generation?.refundStatus,
                        submissionUnknown = parsed?.submissionUnknown == true,
                        generation = parsed?.generation
                    )
                )
            }
        } catch (e: Exception) {
            Result.failure(AiAvatarApiException(formatSafeException(e), httpCode = 0))
        }
    }

    suspend fun pollAiAvatarJob(generationId: String): Result<AiAvatarJobStatusResponse> {
        val currentToken = _token.value ?: return Result.failure(Exception("Sign in required"))
        return try {
            val response = apiService.getAiAvatarJobStatus("Bearer $currentToken", generationId)
            if (response.isSuccessful && response.body() != null) {
                Result.success(response.body()!!)
            } else {
                Result.failure(Exception(extractErrorMessage(response)))
            }
        } catch (e: Exception) {
            Result.failure(Exception(formatSafeException(e)))
        }
    }

    /**
     * Resolves a private /api/media/<fileId> reference into an authorized short-lived R2 presigned URL
     * (or same-origin signed fallback URL) so VideoView, MediaPlayer, and DownloadManager can access
     * private owner-isolated R2 media without exposing Bearer tokens or raw WaveSpeed URLs.
     */
    suspend fun resolveAuthorizedMediaUrl(rawUrlOrPath: String?): Result<String> {
        val raw = rawUrlOrPath?.trim()
        if (raw.isNullOrBlank()) {
            return Result.failure(Exception("Media URL is unavailable"))
        }
        if (raw.contains("/api/media/signed/")) {
            val resolved = if (raw.startsWith("http://") || raw.startsWith("https://")) raw
            else "${com.aiprimestudio.app.BuildConfig.SERVER_URL.trimEnd('/')}/${raw.trimStart('/')}"
            return Result.success(resolved)
        }
        val marker = "/api/media/"
        val idx = raw.indexOf(marker)
        if (idx >= 0) {
            val after = raw.substring(idx + marker.length).substringBefore('?').substringBefore('/')
            val currentToken = _token.value
            if (after.isNotBlank() && !currentToken.isNullOrBlank()) {
                return try {
                    val response = apiService.getSignedMediaUrl("Bearer $currentToken", after)
                    if (response.isSuccessful && response.body()?.success == true) {
                        val b = response.body()!!
                        val target = b.url?.takeIf { it.isNotBlank() }
                            ?: b.fallbackUrl?.takeIf { it.isNotBlank() }
                            ?: b.downloadUrl?.takeIf { it.isNotBlank() }
                        if (target != null) {
                            val absolute = if (target.startsWith("http://") || target.startsWith("https://")) {
                                target
                            } else {
                                "${com.aiprimestudio.app.BuildConfig.SERVER_URL.trimEnd('/')}/${target.trimStart('/')}"
                            }
                            return Result.success(absolute)
                        }
                    }
                    Result.failure(Exception(extractErrorMessage(response)))
                } catch (e: Exception) {
                    Result.failure(Exception(formatSafeException(e)))
                }
            }
        }
        val absolute = if (raw.startsWith("http://") || raw.startsWith("https://")) {
            raw
        } else {
            "${com.aiprimestudio.app.BuildConfig.SERVER_URL.trimEnd('/')}/${raw.trimStart('/')}"
        }
        return Result.success(absolute)
    }

    fun logout() {
        _token.value = null
        _currentUser.value = null
        _currentWallet.value = null
        _currentSubscription.value = null
        _avatarProfiles.value = emptyList()
        prefs?.edit()?.clear()?.apply()
    }
}
