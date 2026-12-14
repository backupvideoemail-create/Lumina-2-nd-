package com.aiprimestudio.app.data.model

import com.aiprimestudio.app.BuildConfig
import com.google.gson.annotations.SerializedName

data class UserProfile(
    @SerializedName("id") val id: String,
    @SerializedName("email") val email: String?,
    @SerializedName("name") val name: String?,
    @SerializedName("avatar") val avatar: String? = null,
    @SerializedName("picture") val picture: String? = null,
    @SerializedName("role") val role: String? = null,
    @SerializedName("credits") val credits: Int = 0,
    @SerializedName("subscriptionStatus") val subscriptionStatus: String? = null
) {
    val displayAvatar: String?
        get() = avatar?.takeIf { it.isNotBlank() } ?: picture
}

data class Wallet(
    @SerializedName("userId") val userId: String = "",
    @SerializedName("balance") val balance: Int = 0,
    @SerializedName("credits") val legacyCredits: Int = 0,
    @SerializedName("lifetimeCredits") val lifetimeCredits: Int = 0,
    @SerializedName("spentCredits") val spentCredits: Int = 0
) {
    val effectiveBalance: Int
        get() = if (balance > 0) balance else legacyCredits
}

data class UserSubscription(
    @SerializedName("id") val id: String = "",
    @SerializedName("userId") val userId: String = "",
    @SerializedName("planId") val planId: String = "",
    @SerializedName("planName") val planName: String = "",
    @SerializedName("status") val status: String = "inactive",
    @SerializedName("renewsAt") val renewsAt: String? = null,
    @SerializedName("nextChargeAt") val nextChargeAt: String? = null
)

data class TemplateItem(
    @SerializedName("id") val id: String,
    @SerializedName("title") val title: String,
    @SerializedName("category") val category: String = "Trending",
    @SerializedName("cover") val cover: String? = null,
    @SerializedName("coverImage") val legacyCoverImage: String? = null,
    @SerializedName("thumbnail") val thumbnail: String? = null,
    @SerializedName("sampleResult") val sampleResult: String? = null,
    @SerializedName("sampleAfter") val sampleAfter: String? = null,
    @SerializedName("sampleBefore") val sampleBefore: String? = null,
    @SerializedName("preview") val preview: String? = null,
    @SerializedName("previewVideo") val previewVideo: String? = null,
    @SerializedName("demoVideo") val demoVideo: String? = null,
    @SerializedName("creditCost") val creditCost: Int? = null,
    @SerializedName("costCredits") val costCredits: Int? = null,
    @SerializedName("creditsCost") val creditsCost: Int? = null,
    @SerializedName("badge") val badge: String? = null,
    @SerializedName("type") val type: String? = null,
    @SerializedName("provider") val provider: String? = null,
    @SerializedName("adapter") val adapter: String? = null,
    @SerializedName("isFaceSwap") val isFaceSwap: Boolean? = null,
    @SerializedName("workflow") val workflow: String? = null
) {
    val displayImage: String
        get() {
            val raw = cover?.takeIf { it.isNotBlank() }
                ?: sampleResult?.takeIf { it.isNotBlank() }
                ?: sampleAfter?.takeIf { it.isNotBlank() }
                ?: legacyCoverImage?.takeIf { it.isNotBlank() }
                ?: thumbnail?.takeIf { it.isNotBlank() }
                ?: preview?.takeIf { it.isNotBlank() }
                ?: ""
            if (raw.isBlank()) return ""
            return if (raw.startsWith("http://") || raw.startsWith("https://")) {
                raw
            } else {
                val base = BuildConfig.SERVER_URL.trimEnd('/')
                val path = if (raw.startsWith("/")) raw else "/$raw"
                "$base$path"
            }
        }

    val displayCredits: Int
        get() = creditCost ?: costCredits ?: creditsCost ?: 10

    val requiresLikenessConsent: Boolean
        get() {
            val isVideo = type?.equals("video", ignoreCase = true) == true
            if (!isVideo) return false
            val prov = provider?.trim()?.lowercase()
            val adp = adapter?.trim()
            return prov == "higgsfield" || adp == "faceSwapAdapter" || isFaceSwap == true
        }
}

data class TemplatesResponse(
    @SerializedName("templates") val templates: List<TemplateItem> = emptyList()
)

data class FirebaseSessionRequest(
    @SerializedName("idToken") val idToken: String,
    @SerializedName("name") val name: String? = null,
    @SerializedName("avatar") val avatar: String? = null
)

data class FirebaseSessionResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("user") val user: UserProfile? = null,
    @SerializedName("wallet") val wallet: Wallet? = null,
    @SerializedName("token") val token: String? = null,
    @SerializedName("subscription") val subscription: UserSubscription? = null,
    @SerializedName("isNewUser") val isNewUser: Boolean = false,
    @SerializedName("message") val message: String? = null,
    @SerializedName("error") val error: String? = null
)

data class MeResponse(
    @SerializedName("user") val user: UserProfile? = null,
    @SerializedName("wallet") val wallet: Wallet? = null,
    @SerializedName("activeSubscription") val activeSubscription: UserSubscription? = null,
    @SerializedName("hasActivePlan") val hasActivePlan: Boolean = false,
    @SerializedName("canTopUp") val canTopUp: Boolean = false,
    @SerializedName("isIntroEligible") val isIntroEligible: Boolean = false
)

data class UploadMediaRequest(
    @SerializedName("mediaBase64") val mediaBase64: String,
    @SerializedName("filename") val filename: String = "upload.jpg"
)

data class UploadMediaResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("fileId") val fileId: String? = null,
    @SerializedName("url") val url: String? = null,
    @SerializedName("mimeType") val mimeType: String? = null,
    @SerializedName("sizeBytes") val sizeBytes: Long = 0,
    @SerializedName("error") val error: String? = null
)

data class CreateGenerationRequest(
    @SerializedName("templateId") val templateId: String,
    @SerializedName("inputMediaUrl") val inputMediaUrl: String,
    @SerializedName("customPrompt") val customPrompt: String? = null,
    @SerializedName("likenessConsentAccepted") val likenessConsentAccepted: Boolean? = null
)

data class CreateGenerationResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("generation") val generation: GenerationStatusDetails? = null,
    @SerializedName("remainingCredits") val remainingCredits: Int? = null,
    @SerializedName("error") val error: String? = null
) {
    val generationId: String?
        get() = generation?.id
}

data class GenerationStatusDetails(
    @SerializedName("id") val id: String,
    @SerializedName("status") val status: String,
    @SerializedName("resultMediaUrl") val resultMediaUrl: String? = null,
    @SerializedName("outputUrl") val legacyOutputUrl: String? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("elapsedSeconds") val elapsedSeconds: Int? = null
) {
    val displayResultUrl: String?
        get() {
            val raw = resultMediaUrl?.takeIf { it.isNotBlank() }
                ?: legacyOutputUrl?.takeIf { it.isNotBlank() }
                ?: return null
            return if (raw.startsWith("http://") || raw.startsWith("https://")) {
                raw
            } else {
                val base = BuildConfig.SERVER_URL.trimEnd('/')
                val path = if (raw.startsWith("/")) raw else "/$raw"
                "$base$path"
            }
        }
}

data class GenerationStatusResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("generation") val generation: GenerationStatusDetails? = null,
    @SerializedName("status") val status: String? = null,
    @SerializedName("resultMediaUrl") val resultMediaUrl: String? = null,
    @SerializedName("error") val error: String? = null
) {
    val effectiveResultUrl: String?
        get() = generation?.displayResultUrl ?: resultMediaUrl?.let { raw ->
            if (raw.startsWith("http://") || raw.startsWith("https://")) raw
            else "${BuildConfig.SERVER_URL.trimEnd('/')}/${raw.trimStart('/')}"
        }

    val currentStatus: String
        get() = status ?: generation?.status ?: "processing"
}

data class GooglePlayVerifyRequest(
    @SerializedName("productId") val productId: String,
    @SerializedName("purchaseToken") val purchaseToken: String,
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("packageName") val packageName: String = "com.aiprimestudio.app"
)

data class GooglePlayVerifyResponse(
    @SerializedName("success") val success: Boolean? = null,
    @SerializedName("verified") val verified: Boolean? = null,
    @SerializedName("developerApiVerified") val developerApiVerified: Boolean? = null,
    @SerializedName("duplicate") val duplicate: Boolean? = null,
    @SerializedName("serverAcknowledged") val serverAcknowledged: Boolean? = null,
    @SerializedName("serverConsumed") val serverConsumed: Boolean? = null,
    @SerializedName("acknowledgementPending") val acknowledgementPending: Boolean? = null,
    @SerializedName("consumptionPending") val consumptionPending: Boolean? = null,
    @SerializedName("retryable") val retryable: Boolean? = null,
    @SerializedName("reconciliationRequired") val reconciliationRequired: Boolean? = null,
    @SerializedName("creditsAdded") val creditsAdded: Int? = null,
    @SerializedName("orderId") val orderId: String? = null,
    @SerializedName("basePlanId") val basePlanId: String? = null,
    @SerializedName("offerId") val offerId: String? = null,
    @SerializedName("expiryTime") val expiryTime: String? = null,
    @SerializedName("message") val message: String? = null,
    @SerializedName("wallet") val wallet: Wallet? = null,
    @SerializedName("subscription") val subscription: UserSubscription? = null,
    @SerializedName("profile") val profile: UserProfile? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("code") val code: String? = null
)

data class DeleteAccountResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("message") val message: String? = null,
    @SerializedName("error") val error: String? = null
)

data class ReportRequest(
    @SerializedName("generationId") val generationId: String? = null,
    @SerializedName("templateId") val templateId: String? = null,
    @SerializedName("reason") val reason: String,
    @SerializedName("details") val details: String? = null
)

data class ReportResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("reportId") val reportId: String? = null,
    @SerializedName("message") val message: String? = null,
    @SerializedName("error") val error: String? = null
)

data class GenerationsListResponse(
    @SerializedName("generations") val generations: List<GenerationItem> = emptyList()
)

data class GenerationItem(
    @SerializedName("id") val id: String,
    @SerializedName("status") val status: String = "completed",
    @SerializedName("resultMediaUrl") val resultMediaUrl: String? = null,
    @SerializedName("resultVideoPreview") val resultVideoPreview: String? = null,
    @SerializedName("createdAt") val createdAt: String? = null,
    @SerializedName("completedAt") val completedAt: String? = null,
    @SerializedName("templateId") val templateId: String? = null,
    @SerializedName("templateTitle") val templateTitle: String? = null,
    @SerializedName("templateType") val templateType: String? = null,
    @SerializedName("workflow") val workflow: String? = null,
    @SerializedName("avatarMode") val avatarMode: String? = null,
    @SerializedName("avatarProfileId") val avatarProfileId: String? = null,
    @SerializedName("avatarName") val avatarName: String? = null,
    @SerializedName("voiceMode") val voiceMode: String? = null,
    @SerializedName("voiceLanguage") val voiceLanguage: String? = null,
    @SerializedName("presetVoiceId") val presetVoiceId: String? = null,
    @SerializedName("spokenScript") val spokenScript: String? = null,
    @SerializedName("creditCost") val creditCost: Int? = null,
    @SerializedName("excessRefundCredits") val excessRefundCredits: Int? = null,
    @SerializedName("excessRefunded") val excessRefunded: Boolean? = null,
    @SerializedName("refundStatus") val refundStatus: String? = null,
    @SerializedName("submissionState") val submissionState: String? = null,
    @SerializedName("error") val error: String? = null
) {
    val isAvatarGeneration: Boolean
        get() = workflow == "AVATAR_LIP_SYNC" ||
            workflow == "AVATAR_SPEAK_SCRIPT" ||
            templateId == "ai_avatar_lip_sync" ||
            templateId == "ai_avatar_speak_script" ||
            !avatarMode.isNullOrBlank()

    val effectiveResultUrl: String?
        get() {
            val raw = resultMediaUrl?.takeIf { it.isNotBlank() }
                ?: resultVideoPreview?.takeIf { it.isNotBlank() }
                ?: return null
            return if (raw.startsWith("http://") || raw.startsWith("https://")) {
                raw
            } else {
                val base = BuildConfig.SERVER_URL.trimEnd('/')
                val path = if (raw.startsWith("/")) raw else "/$raw"
                "$base$path"
            }
        }
}

data class SignedMediaUrlResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("url") val url: String? = null,
    @SerializedName("fallbackUrl") val fallbackUrl: String? = null,
    @SerializedName("downloadUrl") val downloadUrl: String? = null,
    @SerializedName("mimeType") val mimeType: String? = null,
    @SerializedName("sizeBytes") val sizeBytes: Long? = null,
    @SerializedName("provider") val provider: String? = null,
    @SerializedName("expiresInSeconds") val expiresInSeconds: Int? = null,
    @SerializedName("expiresAt") val expiresAt: String? = null,
    @SerializedName("error") val error: String? = null
)

data class AiAvatarGateStateResponse(
    @SerializedName("enabled") val enabled: Boolean = false,
    @SerializedName("providerReady") val providerReady: Boolean = false,
    @SerializedName("modeAReady") val modeAReady: Boolean? = null,
    @SerializedName("modeBReady") val modeBReady: Boolean? = null,
    @SerializedName("modeBPresetReady") val modeBPresetReady: Boolean? = null,
    @SerializedName("modeBMyVoiceReady") val modeBMyVoiceReady: Boolean? = null,
    @SerializedName("source") val source: String = "env_default_off",
    @SerializedName("reason") val reason: String = "AI Avatar Studio status unavailable."
) {
    val effectiveModeAReady: Boolean
        get() = enabled && (modeAReady ?: providerReady)

    val effectiveModeBPresetReady: Boolean
        get() = enabled && (modeBPresetReady == true)

    val effectiveModeBMyVoiceReady: Boolean
        get() = enabled && (modeBMyVoiceReady == true)

    val effectiveModeBReady: Boolean
        get() = enabled && (modeBReady == true || effectiveModeBPresetReady || effectiveModeBMyVoiceReady)
}

data class AiAvatarConsentRecordDto(
    @SerializedName("id") val id: String = "",
    @SerializedName("profileId") val profileId: String = "",
    @SerializedName("userId") val userId: String = "",
    @SerializedName("consentType") val consentType: String = "",
    @SerializedName("mediaFileId") val mediaFileId: String = "",
    @SerializedName("mediaVersion") val mediaVersion: Int = 1,
    @SerializedName("policyVersion") val policyVersion: String = "",
    @SerializedName("accepted") val accepted: Boolean = false,
    @SerializedName("acceptedAt") val acceptedAt: String = "",
    @SerializedName("auditRef") val auditRef: String = "",
    @SerializedName("status") val status: String = "active"
)

data class AiAvatarProfileDto(
    @SerializedName("id") val id: String,
    @SerializedName("userId") val userId: String? = null,
    @SerializedName("name") val name: String,
    @SerializedName("photoFileId") val photoFileId: String? = null,
    @SerializedName("photoMediaVersion") val photoMediaVersion: Int = 1,
    @SerializedName("photoPreviewUrl") val photoPreviewUrl: String = "",
    @SerializedName("voiceSampleFileId") val voiceSampleFileId: String? = null,
    @SerializedName("voiceMediaVersion") val voiceMediaVersion: Int? = null,
    @SerializedName("voiceSampleName") val voiceSampleName: String? = null,
    @SerializedName("voiceSamplePreviewUrl") val voiceSamplePreviewUrl: String? = null,
    @SerializedName("photoConsentAccepted") val photoConsentAccepted: Boolean = false,
    @SerializedName("voiceConsentAccepted") val voiceConsentAccepted: Boolean = false,
    @SerializedName("photoConsent") val photoConsent: AiAvatarConsentRecordDto? = null,
    @SerializedName("voiceConsent") val voiceConsent: AiAvatarConsentRecordDto? = null,
    @SerializedName("status") val status: String? = "active",
    @SerializedName("createdAt") val createdAt: String = "",
    @SerializedName("updatedAt") val updatedAt: String? = null
) {
    val resolvedPhotoUrl: String
        get() {
            val raw = photoPreviewUrl.trim()
            if (raw.isBlank()) return ""
            return if (raw.startsWith("http://") || raw.startsWith("https://")) {
                raw
            } else {
                "${BuildConfig.SERVER_URL.trimEnd('/')}/${raw.trimStart('/')}"
            }
        }

    val hasVoiceSample: Boolean
        get() = !voiceSampleFileId.isNullOrBlank() || !voiceSamplePreviewUrl.isNullOrBlank()
}

data class AiAvatarProfilesResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("profiles") val profiles: List<AiAvatarProfileDto> = emptyList(),
    @SerializedName("maxProfiles") val maxProfiles: Int = 5,
    @SerializedName("activeCount") val activeCount: Int = 0,
    @SerializedName("error") val error: String? = null
)

data class CreateAvatarProfileRequest(
    @SerializedName("name") val name: String,
    @SerializedName("photoBase64") val photoBase64: String,
    @SerializedName("photoConsentAccepted") val photoConsentAccepted: Boolean,
    @SerializedName("voiceSampleBase64") val voiceSampleBase64: String? = null,
    @SerializedName("voiceSampleName") val voiceSampleName: String? = null,
    @SerializedName("voiceConsentAccepted") val voiceConsentAccepted: Boolean? = null
)

data class UpdateAvatarProfileRequest(
    @SerializedName("name") val name: String? = null,
    @SerializedName("photoBase64") val photoBase64: String? = null,
    @SerializedName("photoConsentAccepted") val photoConsentAccepted: Boolean? = null,
    @SerializedName("voiceSampleBase64") val voiceSampleBase64: String? = null,
    @SerializedName("voiceSampleName") val voiceSampleName: String? = null,
    @SerializedName("voiceConsentAccepted") val voiceConsentAccepted: Boolean? = null,
    @SerializedName("removeVoiceSample") val removeVoiceSample: Boolean? = null
)

data class AiAvatarProfileMutationResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("profile") val profile: AiAvatarProfileDto? = null,
    @SerializedName("code") val code: String? = null,
    @SerializedName("error") val error: String? = null
)

data class DeleteAvatarProfileResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("deletedProfileId") val deletedProfileId: String? = null,
    @SerializedName("deletedMediaCount") val deletedMediaCount: Int = 0,
    @SerializedName("retainedMediaCount") val retainedMediaCount: Int = 0,
    @SerializedName("error") val error: String? = null
)

data class AiAvatarQuoteRequest(
    @SerializedName("mode") val mode: String = "lip_sync",
    @SerializedName("profileId") val profileId: String,
    @SerializedName("jobSessionId") val jobSessionId: String,
    @SerializedName("audioBase64") val audioBase64: String? = null,
    @SerializedName("audioFileName") val audioFileName: String? = null,
    @SerializedName("audioFileId") val audioFileId: String? = null,
    @SerializedName("voiceMode") val voiceMode: String? = null,
    @SerializedName("voiceLanguage") val voiceLanguage: String? = null,
    @SerializedName("presetVoiceId") val presetVoiceId: String? = null,
    @SerializedName("spokenScript") val spokenScript: String? = null,
    @SerializedName("voiceSpeed") val voiceSpeed: Double? = null,
    @SerializedName("audioRightsAcknowledged") val audioRightsAcknowledged: Boolean,
    @SerializedName("visualDirection") val visualDirection: String? = null
)

data class AiAvatarQuoteDto(
    @SerializedName("quoteId") val quoteId: String,
    @SerializedName("mode") val mode: String = "lip_sync",
    @SerializedName("modelId") val modelId: String = "",
    @SerializedName("profileId") val profileId: String = "",
    @SerializedName("jobSessionId") val jobSessionId: String = "",
    @SerializedName("audioFileId") val audioFileId: String = "",
    @SerializedName("audioSha256") val audioSha256: String = "",
    @SerializedName("audioRightsAuditRef") val audioRightsAuditRef: String = "",
    @SerializedName("voiceMode") val voiceMode: String? = null,
    @SerializedName("voiceLanguage") val voiceLanguage: String? = null,
    @SerializedName("presetVoiceId") val presetVoiceId: String? = null,
    @SerializedName("presetVoiceLabel") val presetVoiceLabel: String? = null,
    @SerializedName("speechModelId") val speechModelId: String? = null,
    @SerializedName("estimatedSeconds") val estimatedSeconds: Int? = null,
    @SerializedName("maxEstimatedSeconds") val maxEstimatedSeconds: Int? = null,
    @SerializedName("speechCredits") val speechCredits: Int? = null,
    @SerializedName("estimatedVideoCredits") val estimatedVideoCredits: Int? = null,
    @SerializedName("maxVideoCredits") val maxVideoCredits: Int? = null,
    @SerializedName("estimatedCredits") val estimatedCredits: Int? = null,
    @SerializedName("voiceConsentAuditRef") val voiceConsentAuditRef: String? = null,
    @SerializedName("providerDiscountedPriceUsd") val providerDiscountedPriceUsd: Double = 0.0,
    @SerializedName("providerListPriceUsd") val providerListPriceUsd: Double = 0.0,
    @SerializedName("providerDiscountRate") val providerDiscountRate: Double = 0.0,
    @SerializedName("currency") val currency: String = "USD",
    @SerializedName("usdToInrRate") val usdToInrRate: Double = 0.0,
    @SerializedName("fxSource") val fxSource: String = "",
    @SerializedName("fxFetchedAt") val fxFetchedAt: String = "",
    @SerializedName("markupPercent") val markupPercent: Double = 40.0,
    @SerializedName("estimatedInrCost") val estimatedInrCost: Double = 0.0,
    @SerializedName("creditsRequired") val creditsRequired: Int = 0,
    @SerializedName("quotedAt") val quotedAt: String = "",
    @SerializedName("expiresAt") val expiresAt: String = ""
)

data class AiAvatarQuoteResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("quote") val quote: AiAvatarQuoteDto? = null,
    @SerializedName("code") val code: String? = null,
    @SerializedName("error") val error: String? = null
)

data class AiAvatarPriceIncreaseDto(
    @SerializedName("previousCredits") val previousCredits: Int = 0,
    @SerializedName("newRequiredCredits") val newRequiredCredits: Int = 0,
    @SerializedName("deltaCredits") val deltaCredits: Int? = null,
    @SerializedName("quote") val quote: AiAvatarQuoteDto? = null
)

data class AiAvatarGenerateRequest(
    @SerializedName("mode") val mode: String = "lip_sync",
    @SerializedName("profileId") val profileId: String,
    @SerializedName("jobSessionId") val jobSessionId: String,
    @SerializedName("quoteId") val quoteId: String? = null,
    @SerializedName("audioBase64") val audioBase64: String? = null,
    @SerializedName("audioFileName") val audioFileName: String? = null,
    @SerializedName("audioFileId") val audioFileId: String? = null,
    @SerializedName("voiceMode") val voiceMode: String? = null,
    @SerializedName("voiceLanguage") val voiceLanguage: String? = null,
    @SerializedName("presetVoiceId") val presetVoiceId: String? = null,
    @SerializedName("spokenScript") val spokenScript: String? = null,
    @SerializedName("voiceSpeed") val voiceSpeed: Double? = null,
    @SerializedName("audioRightsAcknowledged") val audioRightsAcknowledged: Boolean,
    @SerializedName("visualDirection") val visualDirection: String? = null,
    @SerializedName("confirmedCreditCost") val confirmedCreditCost: Int? = null,
    @SerializedName("idempotencyKey") val idempotencyKey: String
)

data class AiAvatarGenerationDto(
    @SerializedName("id") val id: String,
    @SerializedName("userId") val userId: String? = null,
    @SerializedName("templateId") val templateId: String? = null,
    @SerializedName("templateTitle") val templateTitle: String? = null,
    @SerializedName("templateType") val templateType: String? = null,
    @SerializedName("workflow") val workflow: String? = null,
    @SerializedName("status") val status: String = "processing",
    @SerializedName("refundStatus") val refundStatus: String? = null,
    @SerializedName("submissionState") val submissionState: String? = null,
    @SerializedName("resultMediaUrl") val resultMediaUrl: String? = null,
    @SerializedName("creditCost") val creditCost: Int? = null,
    @SerializedName("reconciledCostCredits") val reconciledCostCredits: Int? = null,
    @SerializedName("excessRefundCredits") val excessRefundCredits: Int? = null,
    @SerializedName("excessRefunded") val excessRefunded: Boolean? = null,
    @SerializedName("avatarMode") val avatarMode: String? = null,
    @SerializedName("avatarProfileId") val avatarProfileId: String? = null,
    @SerializedName("avatarName") val avatarName: String? = null,
    @SerializedName("voiceMode") val voiceMode: String? = null,
    @SerializedName("voiceLanguage") val voiceLanguage: String? = null,
    @SerializedName("presetVoiceId") val presetVoiceId: String? = null,
    @SerializedName("spokenScript") val spokenScript: String? = null,
    @SerializedName("speechStatus") val speechStatus: String? = null,
    @SerializedName("audioFileId") val audioFileId: String? = null,
    @SerializedName("providerStatus") val providerStatus: String? = null,
    @SerializedName("createdAt") val createdAt: String? = null,
    @SerializedName("completedAt") val completedAt: String? = null,
    @SerializedName("error") val error: String? = null
)

data class AiAvatarGenerateResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("generation") val generation: AiAvatarGenerationDto? = null,
    @SerializedName("stage") val stage: String? = null,
    @SerializedName("quote") val quote: AiAvatarQuoteDto? = null,
    @SerializedName("remainingCredits") val remainingCredits: Int? = null,
    @SerializedName("refunded") val refunded: Boolean? = null,
    @SerializedName("refundStatus") val refundStatus: String? = null,
    @SerializedName("submissionUnknown") val submissionUnknown: Boolean? = null,
    @SerializedName("deduplicated") val deduplicated: Boolean? = null,
    @SerializedName("message") val message: String? = null,
    @SerializedName("code") val code: String? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("priceIncrease") val priceIncrease: AiAvatarPriceIncreaseDto? = null,
    @SerializedName("requiredCredits") val requiredCredits: Int? = null,
    @SerializedName("currentBalance") val currentBalance: Int? = null
)

data class AiAvatarJobStatusResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("generation") val generation: AiAvatarGenerationDto? = null,
    @SerializedName("stage") val stage: String? = null,
    @SerializedName("status") val status: String? = null,
    @SerializedName("providerStatus") val providerStatus: String? = null,
    @SerializedName("resultMediaUrl") val resultMediaUrl: String? = null,
    @SerializedName("resultDeliveryUrl") val resultDeliveryUrl: String? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("code") val code: String? = null
) {
    val currentStatus: String
        get() = status ?: generation?.status ?: "processing"

    val rawMediaPathOrUrl: String?
        get() = resultDeliveryUrl?.takeIf { it.isNotBlank() }
            ?: resultMediaUrl?.takeIf { it.isNotBlank() }
            ?: generation?.resultMediaUrl?.takeIf { it.isNotBlank() }

    val resolvedMediaUrl: String?
        get() {
            val raw = rawMediaPathOrUrl ?: return null
            return if (raw.startsWith("http://") || raw.startsWith("https://")) {
                raw
            } else {
                "${BuildConfig.SERVER_URL.trimEnd('/')}/${raw.trimStart('/')}"
            }
        }
}
