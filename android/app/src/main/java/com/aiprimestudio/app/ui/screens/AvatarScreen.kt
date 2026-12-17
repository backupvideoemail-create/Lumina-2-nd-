package com.aiprimestudio.app.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.aiprimestudio.app.BuildConfig
import com.aiprimestudio.app.data.model.*
import com.aiprimestudio.app.data.repository.AppRepository
import com.aiprimestudio.app.ui.theme.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID

private const val MAX_AVATAR_PROFILES = 5
private const val MAX_AVATAR_PHOTO_BYTES = 10L * 1024L * 1024L
private const val MAX_AVATAR_AUDIO_BYTES = 20L * 1024L * 1024L
private const val MAX_AVATAR_AUDIO_SECONDS = 600

private const val MAX_AVATAR_SCRIPT_CHARS = 500
private const val DEFAULT_AVATAR_PRESET_VOICE_ID = "Puck"

private const val AVATAR_INTRO_EN =
    "Hello! I am your AI avatar created with AI Prime Studio. I am ready to present your message in your chosen voice and style. Tell me, what should I say today?"
private const val AVATAR_INTRO_HI =
    "नमस्कार! मैं AI Prime Studio द्वारा बनाया गया आपका AI अवतार हूँ। मैं आपकी चुनी हुई आवाज़ और अंदाज़ में आपका संदेश प्रस्तुत करने के लिए तैयार हूँ। बताइए, आज मैं क्या कहलवाऊँ?"

private enum class AvatarSubScreen {
    HOME,
    CREATE_OR_EDIT_PROFILE,
    LIP_SYNC,
    SPEAK_SCRIPT,
    RESULT
}

private data class AvatarPresetVoice(
    val voiceId: String,
    val label: String,
    val gender: String,
    val tone: String
)

private val AVATAR_PRESET_VOICES = listOf(
    AvatarPresetVoice("Puck", "Aarav · Youthful Creator", "Male", "Crisp & Friendly"),
    AvatarPresetVoice("Charon", "Vikram · Authoritative Host", "Male", "Deep & Clear"),
    AvatarPresetVoice("Fenrir", "Rohan · Energetic Promoter", "Male", "Excited & Punchy"),
    AvatarPresetVoice("Orus", "Arjun · Confident Anchor", "Male", "Firm & Confident"),
    AvatarPresetVoice("Iapetus", "Kabir · Clear Explainer", "Male", "Clear & Neutral"),
    AvatarPresetVoice("Algieba", "Aditya · Smooth Presenter", "Male", "Smooth & Polished"),
    AvatarPresetVoice("Algenib", "Raghav · Deep & Gravelly", "Male", "Gravelly & Strong"),
    AvatarPresetVoice("Alnilam", "Karan · Bold Speaker", "Male", "Bold & Firm"),
    AvatarPresetVoice("Achird", "Rahul · Friendly Buddy", "Male", "Friendly & Casual"),
    AvatarPresetVoice("Sadaltager", "Siddharth · Expert Guide", "Male", "Knowledgeable & Calm"),
    AvatarPresetVoice("Sadachbia", "Ishaan · Lively Vlogger", "Male", "Lively & Fun"),
    AvatarPresetVoice("Umbriel", "Neel · Easy-going Talker", "Male", "Easy-going & Relaxed"),
    AvatarPresetVoice("Kore", "Priya · Clear Studio Host", "Female", "Warm & Natural"),
    AvatarPresetVoice("Aoede", "Kavya · Storyteller", "Female", "Expressive & Soft"),
    AvatarPresetVoice("Zephyr", "Ananya · Cheerful Voice", "Female", "Bright & Cheerful"),
    AvatarPresetVoice("Leda", "Diya · Youthful Voice", "Female", "Youthful & Fresh"),
    AvatarPresetVoice("Sulafat", "Meera · Warm Voice", "Female", "Warm & Caring"),
    AvatarPresetVoice("Callirrhoe", "Riya · Easy-going Voice", "Female", "Easy-going & Natural"),
    AvatarPresetVoice("Vindemiatrix", "Ishita · Gentle Voice", "Female", "Gentle & Soft"),
    AvatarPresetVoice("Gacrux", "Anita · Mature Narrator", "Female", "Mature & Steady")
)

private val AVATAR_VOICE_SPEEDS = listOf(
    0.85 to "0.85x Slow",
    1.0 to "1.0x Normal",
    1.15 to "1.15x Fast"
)

private data class PickedBinaryFile(
    val displayName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val durationSeconds: Int?,
    val dataUrl: String
)

private data class AvatarActiveJobState(
    val generationId: String,
    val mode: String = "lip_sync",
    val avatarProfileId: String?,
    val avatarName: String,
    val avatarPhotoUrl: String,
    val audioName: String,
    val voiceMode: String? = null,
    val voiceLanguage: String? = null,
    val presetVoiceLabel: String? = null,
    val spokenScript: String? = null,
    val stage: String,
    val status: String,
    val providerStatus: String? = null,
    val submissionState: String? = null,
    val refundStatus: String? = null,
    val creditCost: Int? = null,
    val excessRefundCredits: Int? = null,
    val excessRefunded: Boolean? = null,
    val rawMediaUrl: String? = null,
    val resolvedDeliveryUrl: String? = null,
    val errorMessage: String? = null
)

private fun authorizedImageRequest(context: Context, url: String?, authToken: String?): Any? {
    val cleanUrl = url?.trim().takeIf { !it.isNullOrBlank() } ?: return null
    val serverBase = BuildConfig.SERVER_URL.trimEnd('/')
    val isFirstPartyPrivate = cleanUrl.startsWith(serverBase) && cleanUrl.contains("/api/media/")
    val builder = ImageRequest.Builder(context)
        .data(cleanUrl)
        .crossfade(true)
    if (isFirstPartyPrivate && !authToken.isNullOrBlank()) {
        builder.addHeader("Authorization", "Bearer $authToken")
    }
    return builder.build()
}

private fun queryUriMeta(context: Context, uri: Uri): Pair<String, Long> {
    var name = "selected_file"
    var size = -1L
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
        ?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIdx >= 0) {
                    name = cursor.getString(nameIdx)?.takeIf { it.isNotBlank() } ?: name
                }
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    size = cursor.getLong(sizeIdx)
                }
            }
        }
    return name to size
}

private suspend fun readPickedPhotoAsDataUrl(context: Context, uri: Uri): Result<PickedBinaryFile> =
    withContext(Dispatchers.IO) {
        try {
            val (displayName, queriedSize) = queryUriMeta(context, uri)
            if (queriedSize > MAX_AVATAR_PHOTO_BYTES) {
                return@withContext Result.failure(Exception("Portrait photo exceeds the 10 MB limit."))
            }
            val rawMime = (context.contentResolver.getType(uri) ?: "image/jpeg").lowercase()
            val normalizedMime = when {
                rawMime.contains("png") -> "image/png"
                rawMime.contains("webp") -> "image/webp"
                rawMime.contains("jpeg") || rawMime.contains("jpg") -> "image/jpeg"
                else -> return@withContext Result.failure(Exception("Portrait photo must be JPG, PNG, or WebP."))
            }
            val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0L
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > MAX_AVATAR_PHOTO_BYTES) {
                        return@withContext Result.failure(Exception("Portrait photo exceeds the 10 MB limit."))
                    }
                    out.write(buf, 0, read)
                }
                out.toByteArray()
            } ?: return@withContext Result.failure(Exception("Could not open selected portrait photo."))

            if (bytes.isEmpty()) {
                return@withContext Result.failure(Exception("Selected portrait photo is empty."))
            }
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            Result.success(
                PickedBinaryFile(
                    displayName = displayName,
                    mimeType = normalizedMime,
                    sizeBytes = bytes.size.toLong(),
                    durationSeconds = null,
                    dataUrl = "data:$normalizedMime;base64,$b64"
                )
            )
        } catch (e: Exception) {
            Result.failure(Exception(e.message ?: "Failed to read portrait photo."))
        }
    }

private suspend fun readPickedAudioAsDataUrl(context: Context, uri: Uri): Result<PickedBinaryFile> =
    withContext(Dispatchers.IO) {
        try {
            val (displayName, queriedSize) = queryUriMeta(context, uri)
            if (queriedSize > MAX_AVATAR_AUDIO_BYTES) {
                return@withContext Result.failure(Exception("Audio file exceeds the 20 MB limit."))
            }
            val lowerName = displayName.lowercase()
            val rawMime = (context.contentResolver.getType(uri) ?: "").lowercase()
            val ext = lowerName.substringAfterLast('.', "")
            val allowedExts = setOf("mp3", "wav", "m4a", "aac", "ogg", "webm")
            val isAllowedAudio = rawMime.startsWith("audio/") || ext in allowedExts
            if (!isAllowedAudio) {
                return@withContext Result.failure(
                    Exception("Unsupported audio format. Please pick MP3, WAV, M4A, AAC, OGG, or WebM.")
                )
            }
            val normalizedMime = when {
                rawMime == "audio/mpeg" || ext == "mp3" -> "audio/mpeg"
                rawMime.contains("wav") || ext == "wav" -> "audio/wav"
                rawMime.contains("mp4") || rawMime.contains("m4a") || ext == "m4a" -> "audio/mp4"
                rawMime.contains("aac") || ext == "aac" -> "audio/aac"
                rawMime.contains("ogg") || ext == "ogg" -> "audio/ogg"
                rawMime.contains("webm") || ext == "webm" -> "audio/webm"
                rawMime.startsWith("audio/") -> rawMime
                else -> "audio/mpeg"
            }

            var durationSeconds: Int? = null
            val mmr = MediaMetadataRetriever()
            try {
                mmr.setDataSource(context, uri)
                val durMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                if (durMs != null && durMs > 0) {
                    durationSeconds = kotlin.math.ceil(durMs / 1000.0).toInt()
                }
            } catch (_: Exception) {
                // Server will authoritatively probe bytes with FFmpeg/header parser as fallback
            } finally {
                try { mmr.release() } catch (_: Exception) {}
            }

            if (durationSeconds != null && durationSeconds > MAX_AVATAR_AUDIO_SECONDS) {
                return@withContext Result.failure(
                    Exception("Audio is $durationSeconds seconds long. Maximum allowed is ${MAX_AVATAR_AUDIO_SECONDS / 60} minutes (600s).")
                )
            }

            val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0L
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > MAX_AVATAR_AUDIO_BYTES) {
                        return@withContext Result.failure(Exception("Audio file exceeds the 20 MB limit."))
                    }
                    out.write(buf, 0, read)
                }
                out.toByteArray()
            } ?: return@withContext Result.failure(Exception("Could not open selected audio file."))

            if (bytes.isEmpty()) {
                return@withContext Result.failure(Exception("Selected audio track is empty."))
            }

            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            Result.success(
                PickedBinaryFile(
                    displayName = displayName,
                    mimeType = normalizedMime,
                    sizeBytes = bytes.size.toLong(),
                    durationSeconds = durationSeconds,
                    dataUrl = "data:$normalizedMime;base64,$b64"
                )
            )
        } catch (e: Exception) {
            Result.failure(Exception(e.message ?: "Failed to read audio file."))
        }
    }

private fun formatAvatarTimer(totalSeconds: Int): String {
    val safe = totalSeconds.coerceAtLeast(0)
    val mins = safe / 60
    val secs = safe % 60
    return "%02d:%02d".format(mins, secs)
}

private fun createAvatarCameraTempUri(context: Context): Pair<File, Uri> {
    val photoFile = File(context.cacheDir, "avatar_selfie_${System.currentTimeMillis()}.jpg")
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", photoFile)
    return photoFile to uri
}

private fun buildFrontCameraCaptureIntent(outputUri: Uri): Intent {
    return Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
        putExtra(MediaStore.EXTRA_OUTPUT, outputUri)
        putExtra("android.intent.extras.CAMERA_FACING", 1)
        putExtra("android.intent.extras.LENS_FACING_FRONT", 1)
        putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    }
}

private suspend fun readRecordedAudioFileAsDataUrl(file: File, displayName: String): Result<PickedBinaryFile> =
    withContext(Dispatchers.IO) {
        try {
            if (!file.exists() || file.length() <= 0L) {
                return@withContext Result.failure(Exception("Recorded audio file is empty."))
            }
            if (file.length() > MAX_AVATAR_AUDIO_BYTES) {
                return@withContext Result.failure(Exception("Recorded audio exceeds the 20 MB limit."))
            }
            var durationSeconds: Int? = null
            val mmr = MediaMetadataRetriever()
            try {
                mmr.setDataSource(file.absolutePath)
                val durMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                if (durMs != null && durMs > 0) {
                    durationSeconds = kotlin.math.ceil(durMs / 1000.0).toInt()
                }
            } catch (_: Exception) {
                // Server probes duration authoritatively as fallback
            } finally {
                try { mmr.release() } catch (_: Exception) {}
            }
            if (durationSeconds != null && durationSeconds > MAX_AVATAR_AUDIO_SECONDS) {
                return@withContext Result.failure(
                    Exception("Audio is $durationSeconds seconds long. Maximum allowed is ${MAX_AVATAR_AUDIO_SECONDS / 60} minutes (600s).")
                )
            }
            val bytes = file.readBytes()
            if (bytes.isEmpty()) {
                return@withContext Result.failure(Exception("Recorded audio track is empty."))
            }
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            Result.success(
                PickedBinaryFile(
                    displayName = displayName,
                    mimeType = "audio/mp4",
                    sizeBytes = bytes.size.toLong(),
                    durationSeconds = durationSeconds,
                    dataUrl = "data:audio/mp4;base64,$b64"
                )
            )
        } catch (e: Exception) {
            Result.failure(Exception(e.message ?: "Failed to prepare recorded audio."))
        }
    }

private fun shouldPreserveIdempotencyKey(ex: AppRepository.AiAvatarApiException): Boolean {
    if (ex.httpCode == 0) return true
    if (ex.errorCode in setOf(
            "IDEMPOTENCY_IN_PROGRESS",
            "PREVIOUS_ATTEMPT_REFUND_PENDING",
            "AUTHORITATIVE_DB_UNAVAILABLE",
            "IDEMPOTENCY_LEASE_PREEMPTED"
        )
    ) {
        return true
    }
    if (ex.httpCode >= 500 && ex.httpCode != 501 && !ex.refunded && ex.refundStatus != "refunded") {
        return true
    }
    return false
}

@Composable
fun AvatarScreen(
    repository: AppRepository,
    onNavigateToSubscription: () -> Unit,
    onNavigateToProfile: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val user by repository.currentUser.collectAsState()
    val authToken by repository.token.collectAsState()
    val wallet by repository.currentWallet.collectAsState()
    val gate by repository.aiAvatarGate.collectAsState()
    val profiles by repository.avatarProfiles.collectAsState()

    val isSignedIn = user != null && !authToken.isNullOrBlank()
    val availableCredits = wallet?.effectiveBalance ?: user?.credits ?: 0

    var subScreen by remember { mutableStateOf(AvatarSubScreen.HOME) }
    var returnSubScreenAfterProfile by remember { mutableStateOf(AvatarSubScreen.HOME) }
    var editingProfile by remember { mutableStateOf<AiAvatarProfileDto?>(null) }
    var activeJob by remember { mutableStateOf<AvatarActiveJobState?>(null) }

    var isLoadingHome by remember { mutableStateOf(false) }
    var homeError by remember { mutableStateOf<String?>(null) }
    var myAvatarCreations by remember { mutableStateOf<List<GenerationItem>>(emptyList()) }

    fun reloadAvatarHub() {
        scope.launch {
            isLoadingHome = true
            homeError = null
            val gateRes = repository.fetchAiAvatarFeatures()
            if (gateRes.isFailure) {
                homeError = gateRes.exceptionOrNull()?.message
            }
            if (isSignedIn) {
                val profRes = repository.fetchAvatarProfiles()
                if (profRes.isFailure && homeError == null) {
                    homeError = profRes.exceptionOrNull()?.message
                }
                val genRes = repository.fetchMyCreations()
                if (genRes.isSuccess) {
                    myAvatarCreations = (genRes.getOrNull() ?: emptyList()).filter { it.isAvatarGeneration }
                }
            } else {
                myAvatarCreations = emptyList()
            }
            isLoadingHome = false
        }
    }

    LaunchedEffect(isSignedIn, user?.id) {
        reloadAvatarHub()
    }

    when (subScreen) {
        AvatarSubScreen.HOME -> {
            AvatarHomeView(
                repository = repository,
                gate = gate,
                profiles = profiles,
                avatarCreations = myAvatarCreations,
                isSignedIn = isSignedIn,
                authToken = authToken,
                availableCredits = availableCredits,
                isLoading = isLoadingHome,
                errorMessage = homeError,
                onRefresh = { reloadAvatarHub() },
                onRequireSignIn = onNavigateToProfile,
                onNavigateToSubscription = onNavigateToSubscription,
                onCreateProfile = {
                    if (!isSignedIn) {
                        onNavigateToProfile()
                    } else {
                        editingProfile = null
                        returnSubScreenAfterProfile = AvatarSubScreen.HOME
                        subScreen = AvatarSubScreen.CREATE_OR_EDIT_PROFILE
                    }
                },
                onEditProfile = { prof ->
                    editingProfile = prof
                    returnSubScreenAfterProfile = AvatarSubScreen.HOME
                    subScreen = AvatarSubScreen.CREATE_OR_EDIT_PROFILE
                },
                onOpenLipSync = {
                    if (!isSignedIn) {
                        onNavigateToProfile()
                    } else {
                        subScreen = AvatarSubScreen.LIP_SYNC
                    }
                },
                onOpenSpeakScript = {
                    if (!isSignedIn) {
                        onNavigateToProfile()
                    } else {
                        subScreen = AvatarSubScreen.SPEAK_SCRIPT
                    }
                },
                onOpenCreation = { gen ->
                    scope.launch {
                        val signedUrl = repository.resolveAuthorizedMediaUrl(gen.effectiveResultUrl).getOrNull()
                        val isModeB = gen.avatarMode == "speak_script" || gen.workflow == "AVATAR_SPEAK_SCRIPT"
                        val presetLbl = gen.presetVoiceId?.let { pid ->
                            AVATAR_PRESET_VOICES.find { it.voiceId == pid }?.label ?: pid
                        }
                        activeJob = AvatarActiveJobState(
                            generationId = gen.id,
                            mode = if (isModeB) "speak_script" else "lip_sync",
                            avatarProfileId = gen.avatarProfileId,
                            avatarName = gen.avatarName ?: gen.templateTitle ?: "AI Avatar",
                            avatarPhotoUrl = profiles.find { it.id == gen.avatarProfileId }?.resolvedPhotoUrl ?: "",
                            audioName = if (isModeB) "Speak My Script" else "Lip-Sync Track",
                            voiceMode = gen.voiceMode,
                            voiceLanguage = gen.voiceLanguage,
                            presetVoiceLabel = presetLbl,
                            spokenScript = gen.spokenScript,
                            stage = when (gen.status) {
                                "completed" -> "completed"
                                "failed" -> "failed"
                                "submission_unknown" -> "saving_result"
                                else -> "creating_video"
                            },
                            status = gen.status,
                            submissionState = gen.submissionState,
                            refundStatus = gen.refundStatus,
                            creditCost = gen.creditCost,
                            excessRefundCredits = gen.excessRefundCredits,
                            excessRefunded = gen.excessRefunded,
                            rawMediaUrl = gen.effectiveResultUrl,
                            resolvedDeliveryUrl = signedUrl,
                            errorMessage = gen.error
                        )
                        subScreen = AvatarSubScreen.RESULT
                    }
                }
            )
        }

        AvatarSubScreen.CREATE_OR_EDIT_PROFILE -> {
            CreateOrEditAvatarProfileView(
                repository = repository,
                existingProfile = editingProfile,
                activeProfileCount = profiles.size,
                authToken = authToken,
                onBack = {
                    editingProfile = null
                    subScreen = returnSubScreenAfterProfile
                },
                onSaved = {
                    editingProfile = null
                    subScreen = returnSubScreenAfterProfile
                    reloadAvatarHub()
                }
            )
        }

        AvatarSubScreen.LIP_SYNC -> {
            LipSyncModeAView(
                repository = repository,
                gate = gate,
                profiles = profiles,
                availableCredits = availableCredits,
                authToken = authToken,
                onBack = { subScreen = AvatarSubScreen.HOME },
                onCreateNewProfile = {
                    editingProfile = null
                    returnSubScreenAfterProfile = AvatarSubScreen.LIP_SYNC
                    subScreen = AvatarSubScreen.CREATE_OR_EDIT_PROFILE
                },
                onNavigateToSubscription = onNavigateToSubscription,
                onJobStarted = { startedJob ->
                    activeJob = startedJob
                    subScreen = AvatarSubScreen.RESULT
                }
            )
        }

        AvatarSubScreen.SPEAK_SCRIPT -> {
            SpeakScriptModeBView(
                repository = repository,
                gate = gate,
                profiles = profiles,
                availableCredits = availableCredits,
                authToken = authToken,
                onBack = { subScreen = AvatarSubScreen.HOME },
                onCreateNewProfile = {
                    editingProfile = null
                    returnSubScreenAfterProfile = AvatarSubScreen.SPEAK_SCRIPT
                    subScreen = AvatarSubScreen.CREATE_OR_EDIT_PROFILE
                },
                onEditProfile = { prof ->
                    editingProfile = prof
                    returnSubScreenAfterProfile = AvatarSubScreen.SPEAK_SCRIPT
                    subScreen = AvatarSubScreen.CREATE_OR_EDIT_PROFILE
                },
                onNavigateToSubscription = onNavigateToSubscription,
                onJobStarted = { startedJob ->
                    activeJob = startedJob
                    subScreen = AvatarSubScreen.RESULT
                }
            )
        }

        AvatarSubScreen.RESULT -> {
            val job = activeJob
            if (job == null) {
                subScreen = AvatarSubScreen.HOME
            } else {
                AvatarResultView(
                    repository = repository,
                    initialJob = job,
                    authToken = authToken,
                    onBack = {
                        reloadAvatarHub()
                        subScreen = AvatarSubScreen.HOME
                    },
                    onRetrySameMode = {
                        subScreen = if (job.mode == "speak_script") AvatarSubScreen.SPEAK_SCRIPT else AvatarSubScreen.LIP_SYNC
                    }
                )
            }
        }
    }
}

@Composable
private fun AvatarHomeView(
    repository: AppRepository,
    gate: AiAvatarGateStateResponse,
    profiles: List<AiAvatarProfileDto>,
    avatarCreations: List<GenerationItem>,
    isSignedIn: Boolean,
    authToken: String?,
    availableCredits: Int,
    isLoading: Boolean,
    errorMessage: String?,
    onRefresh: () -> Unit,
    onRequireSignIn: () -> Unit,
    onNavigateToSubscription: () -> Unit,
    onCreateProfile: () -> Unit,
    onEditProfile: (AiAvatarProfileDto) -> Unit,
    onOpenLipSync: () -> Unit,
    onOpenSpeakScript: () -> Unit,
    onOpenCreation: (GenerationItem) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var confirmDeleteProfile by remember { mutableStateOf<AiAvatarProfileDto?>(null) }
    var deletingProfileId by remember { mutableStateOf<String?>(null) }
    var deleteError by remember { mutableStateOf<String?>(null) }

    val atLimit = profiles.size >= MAX_AVATAR_PROFILES

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "AI AVATAR STUDIO",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Black,
                    color = AmberGold,
                    letterSpacing = 1.sp
                )
                Text(
                    text = "Lip-sync with audio or speak your script (Hindi & English)",
                    fontSize = 12.sp,
                    color = TextSecondary
                )
            }

            Surface(
                shape = CircleShape,
                color = CardSurface,
                modifier = Modifier
                    .border(1.dp, AmberPrimary.copy(alpha = 0.45f), CircleShape)
                    .clickable { onNavigateToSubscription() }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Default.Bolt, contentDescription = null, tint = AmberGold, modifier = Modifier.size(15.dp))
                    Text("$availableCredits", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Feature Flag Status Card (Respects AI_AVATAR_ENABLED strictly)
        if (!gate.enabled) {
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.1f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.45f), RoundedCornerShape(16.dp))
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Icon(Icons.Default.Lock, contentDescription = null, tint = AmberGold, modifier = Modifier.size(22.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "AI Avatar Generation Locked (Server Gate Off)",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = AmberGold
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = gate.reason,
                            fontSize = 11.sp,
                            color = TextSecondary,
                            lineHeight = 15.sp
                        )
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
        } else if (!gate.effectiveModeAReady) {
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.1f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.45f), RoundedCornerShape(16.dp))
            ) {
                Text(
                    text = gate.reason,
                    fontSize = 12.sp,
                    color = AmberGold,
                    modifier = Modifier.padding(14.dp)
                )
            }
            Spacer(modifier = Modifier.height(14.dp))
        }

        if (!isSignedIn) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Sign in with Google", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = AmberGold)
                        Text(
                            "Required to save private Avatar Profiles and generate Mode A Lip-Sync videos.",
                            fontSize = 11.sp,
                            color = TextSecondary
                        )
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = onRequireSignIn,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Sign In", color = Color.Black, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
        }

        if (errorMessage != null) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.14f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, RoseError.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(errorMessage, color = RoseError, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    TextButton(onClick = onRefresh) {
                        Text("Retry", color = AmberGold, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        // Mode A Card (Active Workflow)
        Card(
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.5.dp, if (gate.effectiveModeAReady) AmberGold else CardBorder, RoundedCornerShape(18.dp))
                .clickable { onOpenLipSync() }
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        Brush.horizontalGradient(
                            colors = listOf(Color(0xFF1D1333), CardSurface)
                        )
                    )
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(AmberGold.copy(alpha = 0.18f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.MusicNote, contentDescription = null, tint = AmberGold, modifier = Modifier.size(26.dp))
                }
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Sing / Lip-Sync with My Audio",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = TextPrimary,
                            modifier = Modifier.weight(1f, fill = false)
                        )
                        Surface(
                            color = if (gate.effectiveModeAReady) EmeraldSuccess else AmberGold.copy(alpha = 0.25f),
                            shape = RoundedCornerShape(4.dp)
                        ) {
                            Text(
                                text = if (gate.effectiveModeAReady) "MODE A LIVE" else "GATED",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Black,
                                color = if (gate.effectiveModeAReady) Color.Black else AmberGold,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(3.dp))
                    Text(
                        text = "Upload your song or audio clip, preview live credit cost, and render a lip-synced Avatar video.",
                        fontSize = 12.sp,
                        color = TextSecondary,
                        lineHeight = 16.sp
                    )
                }
                Icon(Icons.Default.ChevronRight, contentDescription = null, tint = AmberGold)
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Mode B Card (Active Speak My Script Workflow)
        Card(
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.5.dp, if (gate.effectiveModeBReady) NeonViolet else CardBorder, RoundedCornerShape(18.dp))
                .clickable { onOpenSpeakScript() }
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        Brush.horizontalGradient(
                            colors = listOf(Color(0xFF211438), CardSurface)
                        )
                    )
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(NeonViolet.copy(alpha = 0.2f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.Mic, contentDescription = null, tint = AmberGold, modifier = Modifier.size(26.dp))
                }
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Speak My Script",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = TextPrimary,
                            modifier = Modifier.weight(1f, fill = false)
                        )
                        Surface(
                            color = if (gate.effectiveModeBReady) EmeraldSuccess else AmberGold.copy(alpha = 0.25f),
                            shape = RoundedCornerShape(4.dp)
                        ) {
                            Text(
                                text = if (gate.effectiveModeBReady) "MODE B LIVE" else "GATED",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Black,
                                color = if (gate.effectiveModeBReady) Color.Black else AmberGold,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(3.dp))
                    Text(
                        text = "Type Hindi or English script — use AI Preset Voices or My Voice (OmniVoice).",
                        fontSize = 12.sp,
                        color = TextSecondary,
                        lineHeight = 16.sp
                    )
                }
                Icon(Icons.Default.ChevronRight, contentDescription = null, tint = AmberGold)
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Mode C Card (Coming Soon)
        Card(
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface.copy(alpha = 0.5f)),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color.White.copy(alpha = 0.05f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.Movie, contentDescription = null, tint = TextMuted)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Cinematic Avatar Reels", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = TextSecondary)
                        Surface(color = Color.White.copy(alpha = 0.1f), shape = RoundedCornerShape(4.dp)) {
                            Text(
                                text = "COMING SOON",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextMuted,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                    Text(
                        text = "Full-motion talking Avatar reels are planned for a future update.",
                        fontSize = 11.sp,
                        color = TextMuted
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(20.dp))

        // Saved Avatar Profiles Section
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "MY AVATAR PROFILES (${profiles.size} / $MAX_AVATAR_PROFILES)",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = TextPrimary
                )
                Text(
                    text = "Private to your account · Required portrait + optional My Voice sample",
                    fontSize = 11.sp,
                    color = TextMuted
                )
            }
            Button(
                onClick = onCreateProfile,
                enabled = !atLimit,
                colors = ButtonDefaults.buttonColors(
                    containerColor = AmberGold,
                    disabledContainerColor = CardSurface
                ),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Icon(Icons.Default.Add, contentDescription = null, tint = if (atLimit) TextMuted else Color.Black, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = if (atLimit) "5/5 Full" else "Create",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (atLimit) TextMuted else Color.Black
                )
            }
        }

        if (deleteError != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(deleteError!!, color = RoseError, fontSize = 12.sp)
        }

        Spacer(modifier = Modifier.height(10.dp))

        when {
            isLoading && profiles.isEmpty() -> {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(color = AmberGold, strokeWidth = 2.5.dp)
                }
            }
            profiles.isEmpty() -> {
                Card(
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = CardSurface),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Default.Face, contentDescription = null, tint = AmberGold, modifier = Modifier.size(36.dp))
                        Text("No Avatar Profiles Yet", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                        Text(
                            text = "Add a clear portrait photo (up to 5 active profiles) to use AI Avatar Studio.",
                            fontSize = 12.sp,
                            color = TextSecondary,
                            textAlign = TextAlign.Center
                        )
                        Button(
                            onClick = onCreateProfile,
                            colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Create My Avatar", color = Color.Black, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
            else -> {
                profiles.forEach { prof ->
                    Card(
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = CardSurface),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 5.dp)
                            .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                AsyncImage(
                                    model = authorizedImageRequest(context, prof.resolvedPhotoUrl, authToken),
                                    contentDescription = prof.name,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .size(58.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .border(1.dp, AmberGold.copy(alpha = 0.5f), RoundedCornerShape(12.dp))
                                        .background(ObsidianBackground)
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = prof.name,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = TextPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Spacer(modifier = Modifier.height(3.dp))
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                        if (prof.photoConsentAccepted) {
                                            Text("Photo consent saved", fontSize = 11.sp, color = EmeraldSuccess, fontWeight = FontWeight.SemiBold)
                                        }
                                        if (prof.hasVoiceSample) {
                                            Text("· Voice ready (Mode B)", fontSize = 11.sp, color = NeonViolet)
                                        }
                                    }
                                }
                            }

                            Spacer(modifier = Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = { onEditProfile(prof) },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Icon(Icons.Default.Edit, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text("Edit", color = TextPrimary, fontSize = 12.sp)
                                }
                                OutlinedButton(
                                    onClick = {
                                        deleteError = null
                                        confirmDeleteProfile = prof
                                    },
                                    enabled = deletingProfileId != prof.id,
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Icon(Icons.Default.Delete, contentDescription = null, tint = RoseError, modifier = Modifier.size(16.dp))
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = if (deletingProfileId == prof.id) "Deleting..." else "Delete",
                                        color = RoseError,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Recent Avatar Creations integrated with My Creations
        if (avatarCreations.isNotEmpty()) {
            Spacer(modifier = Modifier.height(22.dp))
            Text(
                text = "AVATAR CREATIONS (MY CREATIONS)",
                fontSize = 14.sp,
                fontWeight = FontWeight.ExtraBold,
                color = AmberGold
            )
            Spacer(modifier = Modifier.height(10.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(avatarCreations) { item ->
                    Card(
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = CardSurface),
                        modifier = Modifier
                            .width(170.dp)
                            .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                            .clickable { onOpenCreation(item) }
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = item.avatarName ?: item.templateTitle ?: "Lip-Sync",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = TextPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                            Text(
                                text = when (item.status) {
                                    "completed" -> "Ready to Play"
                                    "failed" -> if (item.refundStatus == "refunded") "Failed · Refunded" else "Failed"
                                    "submission_unknown" -> "Verifying Submission"
                                    else -> "Processing..."
                                },
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = when (item.status) {
                                    "completed" -> EmeraldSuccess
                                    "failed" -> RoseError
                                    else -> AmberGold
                                }
                            )
                            Text(
                                text = "Tap to open",
                                fontSize = 11.sp,
                                color = TextMuted
                            )
                        }
                    }
                }
            }
        }
    }

    confirmDeleteProfile?.let { target ->
        AlertDialog(
            onDismissRequest = { if (deletingProfileId == null) confirmDeleteProfile = null },
            containerColor = CardSurface,
            title = { Text("Delete Avatar Profile?", color = TextPrimary, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Delete '${target.name}'? Unreferenced private portrait/voice media will also be cleaned up.",
                    color = TextSecondary,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        scope.launch {
                            deletingProfileId = target.id
                            val res = repository.deleteAvatarProfile(target.id)
                            deletingProfileId = null
                            confirmDeleteProfile = null
                            if (res.isFailure) {
                                deleteError = res.exceptionOrNull()?.message ?: "Could not delete Avatar Profile."
                            }
                        }
                    },
                    enabled = deletingProfileId == null,
                    colors = ButtonDefaults.buttonColors(containerColor = RoseError)
                ) {
                    Text("Confirm Delete", color = Color.White, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { confirmDeleteProfile = null },
                    enabled = deletingProfileId == null
                ) {
                    Text("Cancel", color = TextMuted)
                }
            }
        )
    }
}

@Composable
private fun CreateOrEditAvatarProfileView(
    repository: AppRepository,
    existingProfile: AiAvatarProfileDto?,
    activeProfileCount: Int,
    authToken: String?,
    onBack: () -> Unit,
    onSaved: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val isEditing = existingProfile != null
    val atLimit = !isEditing && activeProfileCount >= MAX_AVATAR_PROFILES

    var name by remember { mutableStateOf(existingProfile?.name ?: "My Studio Avatar") }
    var existingPhotoUrl by remember { mutableStateOf(existingProfile?.resolvedPhotoUrl ?: "") }
    var pickedPhotoUri by remember { mutableStateOf<Uri?>(null) }
    var pickedPhoto by remember { mutableStateOf<PickedBinaryFile?>(null) }
    var photoReplaced by remember { mutableStateOf(false) }

    var voiceSampleName by remember { mutableStateOf(existingProfile?.voiceSampleName ?: "") }
    var hasExistingVoice by remember { mutableStateOf(existingProfile?.hasVoiceSample == true) }
    var pickedVoice by remember { mutableStateOf<PickedBinaryFile?>(null) }
    var voiceReplacedOrAdded by remember { mutableStateOf(false) }
    var voiceRemoved by remember { mutableStateOf(false) }

    // Unchecked by default whenever fresh consent is required (create or media replacement)
    var photoConsentAccepted by remember { mutableStateOf(false) }
    var voiceConsentAccepted by remember { mutableStateOf(false) }

    var isReadingMedia by remember { mutableStateOf(false) }
    var isSaving by remember { mutableStateOf(false) }
    var formError by remember { mutableStateOf<String?>(null) }

    var pendingCaptureFile by remember { mutableStateOf<File?>(null) }
    var pendingCaptureUri by remember { mutableStateOf<Uri?>(null) }
    var previewCameraUri by remember { mutableStateOf<Uri?>(null) }
    var previewCameraFile by remember { mutableStateOf<File?>(null) }
    var voiceRecorderOpen by remember { mutableStateOf(false) }

    val needsPhotoConsent = !isEditing || photoReplaced
    val hasVoiceAttached = (hasExistingVoice && !voiceRemoved) || pickedVoice != null
    val needsVoiceConsent = hasVoiceAttached && (!isEditing || voiceReplacedOrAdded)
    val hasPhoto = pickedPhoto != null || existingPhotoUrl.isNotBlank()

    val photoPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            formError = null
            isReadingMedia = true
            val res = readPickedPhotoAsDataUrl(context, uri)
            isReadingMedia = false
            if (res.isSuccess) {
                pickedPhotoUri = uri
                pickedPhoto = res.getOrNull()
                photoReplaced = true
                photoConsentAccepted = false // Fresh likeness consent required on new/replaced photo
            } else {
                formError = res.exceptionOrNull()?.message ?: "Could not load selected portrait photo."
            }
        }
    }

    val frontCameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val capturedUri = pendingCaptureUri
        val capturedFile = pendingCaptureFile
        pendingCaptureUri = null
        pendingCaptureFile = null
        if (result.resultCode == Activity.RESULT_OK && capturedUri != null && capturedFile != null && capturedFile.exists() && capturedFile.length() > 0L) {
            previewCameraUri = capturedUri
            previewCameraFile = capturedFile
            formError = null
        } else {
            capturedFile?.delete()
        }
    }

    fun launchFrontCameraIntent() {
        formError = null
        try {
            val (file, uri) = createAvatarCameraTempUri(context)
            val intent = buildFrontCameraCaptureIntent(uri)
            if (intent.resolveActivity(context.packageManager) == null) {
                file.delete()
                formError = "No camera app found on this device. Please choose a photo from Gallery."
                return
            }
            pendingCaptureFile?.delete()
            pendingCaptureFile = file
            pendingCaptureUri = uri
            frontCameraLauncher.launch(intent)
        } catch (_: Exception) {
            formError = "Could not launch front camera. Please retry or choose from Gallery."
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            launchFrontCameraIntent()
        } else {
            formError = "Camera permission is required to take a selfie. Please allow it or choose a photo from Gallery."
        }
    }

    fun requestCameraAndTakePhoto() {
        if (isSaving || isReadingMedia) return
        val hasPerm = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (hasPerm) {
            launchFrontCameraIntent()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    val voicePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            formError = null
            isReadingMedia = true
            val res = readPickedAudioAsDataUrl(context, uri)
            isReadingMedia = false
            if (res.isSuccess) {
                val file = res.getOrNull()!!
                pickedVoice = file
                voiceSampleName = file.displayName
                voiceReplacedOrAdded = true
                voiceRemoved = false
                voiceRecorderOpen = false
                voiceConsentAccepted = false // Fresh voice consent required on new/replaced voice
            } else {
                formError = res.exceptionOrNull()?.message ?: "Could not load selected voice sample."
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = TextPrimary)
            }
            Column {
                Text(
                    text = if (isEditing) "EDIT AVATAR PROFILE" else "CREATE AVATAR PROFILE",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Black,
                    color = AmberGold
                )
                Text("Required portrait + optional private voice for Mode B", fontSize = 11.sp, color = TextSecondary)
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        if (atLimit) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.14f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "Maximum $MAX_AVATAR_PROFILES active Avatar Profiles reached. Delete one before creating another.",
                    color = AmberGold,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        if (formError != null) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.15f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, RoseError.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
            ) {
                Text(formError!!, color = RoseError, fontSize = 12.sp, modifier = Modifier.padding(12.dp))
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        // Portrait Picker Card
        Card(
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .height(210.dp)
                .border(1.dp, CardBorder, RoundedCornerShape(18.dp))
                .clickable(enabled = !isSaving && !isReadingMedia) {
                    photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
        ) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                when {
                    pickedPhotoUri != null -> {
                        AsyncImage(
                            model = pickedPhotoUri,
                            contentDescription = "Selected Portrait",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    existingPhotoUrl.isNotBlank() -> {
                        AsyncImage(
                            model = authorizedImageRequest(context, existingPhotoUrl, authToken),
                            contentDescription = "Saved Portrait",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    else -> {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.AddAPhoto, contentDescription = null, tint = AmberGold, modifier = Modifier.size(42.dp))
                            Text("Tap to Select Portrait Photo", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                            Text("Required · JPG, PNG or WebP · Max 10 MB", fontSize = 11.sp, color = TextMuted)
                        }
                    }
                }
                if (hasPhoto) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .background(Color.Black.copy(alpha = 0.55f))
                            .padding(vertical = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (photoReplaced) "New Photo Ready · Tap to Change" else "Tap to Replace Photo",
                            fontSize = 11.sp,
                            color = Color.White,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Button(
                onClick = {
                    photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                },
                enabled = !isSaving && !isReadingMedia,
                colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .height(48.dp)
            ) {
                Icon(Icons.Default.PhotoLibrary, contentDescription = null, tint = Color.Black, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = if (hasPhoto) "Gallery" else "Choose Gallery",
                    color = Color.Black,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp
                )
            }

            OutlinedButton(
                onClick = { requestCameraAndTakePhoto() },
                enabled = !isSaving && !isReadingMedia,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .height(48.dp)
            ) {
                Icon(Icons.Default.PhotoCamera, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = if (hasPhoto) "Retake Selfie" else "Take Photo",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp
                )
            }
        }

        if (previewCameraUri != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold, RoundedCornerShape(16.dp))
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Camera Photo Preview", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = AmberGold)
                    AsyncImage(
                        model = previewCameraUri,
                        contentDescription = "Captured Camera Preview",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(210.dp)
                            .clip(RoundedCornerShape(12.dp))
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = {
                                previewCameraUri = null
                                previewCameraFile?.delete()
                                previewCameraFile = null
                                requestCameraAndTakePhoto()
                            },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text("Retake", color = TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        Button(
                            onClick = {
                                val targetUri = previewCameraUri ?: return@Button
                                scope.launch {
                                    isReadingMedia = true
                                    formError = null
                                    val res = readPickedPhotoAsDataUrl(context, targetUri)
                                    isReadingMedia = false
                                    if (res.isSuccess) {
                                        pickedPhotoUri = targetUri
                                        pickedPhoto = res.getOrNull()
                                        photoReplaced = true
                                        photoConsentAccepted = false // Fresh likeness consent required
                                        previewCameraUri = null
                                        previewCameraFile = null
                                    } else {
                                        formError = res.exceptionOrNull()?.message ?: "Could not load captured photo."
                                    }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                            modifier = Modifier.weight(1.2f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text("Use Photo", color = Color.Black, fontSize = 12.sp, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        OutlinedTextField(
            value = name,
            onValueChange = { if (it.length <= 80) name = it },
            enabled = !isSaving,
            label = { Text("Profile Name", color = TextSecondary) },
            singleLine = true,
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary,
                focusedBorderColor = AmberGold,
                unfocusedBorderColor = CardBorder,
                focusedContainerColor = CardSurface,
                unfocusedContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(16.dp))

        // Optional Private Voice Sample (Mode B · My Voice via OmniVoice)
        Card(
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Optional Voice Sample", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                    Text("Mode B · My Voice", fontSize = 10.sp, color = NeonViolet, fontWeight = FontWeight.Bold)
                }
                Text(
                    text = "Stored privately for Mode B · My Voice (OmniVoice). Mode A uses the audio track you pick per job.",
                    fontSize = 11.sp,
                    color = TextSecondary,
                    lineHeight = 15.sp
                )
                if (hasVoiceAttached) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(ObsidianBackground, RoundedCornerShape(10.dp))
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(Icons.Default.Mic, contentDescription = null, tint = NeonViolet, modifier = Modifier.size(18.dp))
                            Text(
                                text = voiceSampleName.ifBlank { "Saved Voice Reference" },
                                fontSize = 12.sp,
                                color = TextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        TextButton(
                            onClick = {
                                pickedVoice = null
                                voiceSampleName = ""
                                voiceReplacedOrAdded = false
                                voiceRemoved = hasExistingVoice
                                voiceRecorderOpen = false
                                voiceConsentAccepted = false
                            },
                            enabled = !isSaving
                        ) {
                            Text("Remove", color = RoseError, fontSize = 12.sp)
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            voiceRecorderOpen = false
                            voicePicker.launch(arrayOf("audio/*"))
                        },
                        enabled = !isSaving && !isReadingMedia,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.UploadFile, contentDescription = null, tint = NeonViolet, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = if (hasVoiceAttached) "Upload New" else "Upload Voice",
                            color = TextPrimary,
                            fontSize = 12.sp
                        )
                    }
                    OutlinedButton(
                        onClick = { voiceRecorderOpen = !voiceRecorderOpen },
                        enabled = !isSaving && !isReadingMedia,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Mic, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = if (hasVoiceAttached) "Re-record" else "Record My Voice",
                            color = AmberGold,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }

                if (voiceRecorderOpen) {
                    AvatarAudioRecorderCard(
                        title = "Record My Voice Sample",
                        subtitle = "Speak naturally for 5–30 seconds. Saved privately for Mode B (OmniVoice).",
                        filePrefix = "My_Voice_Sample",
                        useLabel = "Use Voice Sample",
                        enabled = !isSaving && !isReadingMedia,
                        onUseRecording = { recorded ->
                            pickedVoice = recorded
                            voiceSampleName = recorded.displayName
                            voiceReplacedOrAdded = true
                            voiceRemoved = false
                            voiceConsentAccepted = false // Fresh explicit voice consent required
                            voiceRecorderOpen = false
                            formError = null
                        },
                        onDismiss = { voiceRecorderOpen = false }
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Separate Consents — Required ONLY when creating or replacing the matching media
        if (needsPhotoConsent) {
            ConsentCheckboxCard(
                title = "Photo / Likeness Consent (Required)",
                subtitle = "I confirm I have permission and consent to use this portrait photo.",
                checked = photoConsentAccepted,
                enabled = !isSaving,
                onCheckedChange = {
                    photoConsentAccepted = it
                    formError = null
                }
            )
            Spacer(modifier = Modifier.height(10.dp))
        }

        if (needsVoiceConsent) {
            ConsentCheckboxCard(
                title = "Voice Cloning Consent (Required for Voice Sample)",
                subtitle = "This voice is mine, or I have the speaker's explicit permission to store and use it for future voice features.",
                checked = voiceConsentAccepted,
                enabled = !isSaving,
                onCheckedChange = {
                    voiceConsentAccepted = it
                    formError = null
                }
            )
            Spacer(modifier = Modifier.height(10.dp))
        }

        if (!needsPhotoConsent && !needsVoiceConsent) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = EmeraldSuccess.copy(alpha = 0.12f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, EmeraldSuccess.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Default.VerifiedUser, contentDescription = null, tint = EmeraldSuccess, modifier = Modifier.size(18.dp))
                    Text(
                        text = "Likeness permission is already saved for this media. Renaming does not require re-acceptance.",
                        fontSize = 11.sp,
                        color = EmeraldSuccess
                    )
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }

        Spacer(modifier = Modifier.height(8.dp))

        Button(
            onClick = {
                val cleanName = name.trim()
                if (cleanName.isBlank()) {
                    formError = "Please enter a name for your Avatar Profile."
                    return@Button
                }
                if (atLimit) {
                    formError = "Maximum $MAX_AVATAR_PROFILES active Avatar Profiles allowed."
                    return@Button
                }
                if (!hasPhoto) {
                    formError = "A portrait photo is required."
                    return@Button
                }
                if (needsPhotoConsent && !photoConsentAccepted) {
                    formError = "Please accept Photo / Likeness Consent to save."
                    return@Button
                }
                if (needsVoiceConsent && !voiceConsentAccepted) {
                    formError = "Please accept Voice Cloning Consent for the attached voice sample."
                    return@Button
                }

                scope.launch {
                    isSaving = true
                    formError = null
                    val res = if (isEditing && existingProfile != null) {
                        repository.updateAvatarProfile(
                            profileId = existingProfile.id,
                            request = UpdateAvatarProfileRequest(
                                name = cleanName,
                                photoBase64 = if (photoReplaced) pickedPhoto?.dataUrl else null,
                                photoConsentAccepted = if (photoReplaced) true else null,
                                voiceSampleBase64 = if (voiceReplacedOrAdded && !voiceRemoved) pickedVoice?.dataUrl else null,
                                voiceSampleName = if (voiceReplacedOrAdded && !voiceRemoved) voiceSampleName else null,
                                voiceConsentAccepted = if (voiceReplacedOrAdded && !voiceRemoved) true else null,
                                removeVoiceSample = if (voiceRemoved) true else null
                            )
                        )
                    } else {
                        repository.createAvatarProfile(
                            CreateAvatarProfileRequest(
                                name = cleanName,
                                photoBase64 = pickedPhoto!!.dataUrl,
                                photoConsentAccepted = true,
                                voiceSampleBase64 = pickedVoice?.dataUrl,
                                voiceSampleName = pickedVoice?.displayName,
                                voiceConsentAccepted = if (pickedVoice != null) true else null
                            )
                        )
                    }
                    isSaving = false
                    if (res.isSuccess) {
                        onSaved()
                    } else {
                        formError = res.exceptionOrNull()?.message ?: "Could not save Avatar Profile."
                    }
                }
            },
            enabled = !isSaving && !isReadingMedia && !atLimit,
            colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            if (isSaving || isReadingMedia) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = Color.Black, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text(
                text = when {
                    isReadingMedia -> "Preparing Media..."
                    isSaving -> "Saving..."
                    isEditing -> "Save Changes"
                    else -> "Save Avatar Profile"
                },
                color = Color.Black,
                fontWeight = FontWeight.Black,
                fontSize = 15.sp
            )
        }
    }
}

@Composable
private fun LipSyncModeAView(
    repository: AppRepository,
    gate: AiAvatarGateStateResponse,
    profiles: List<AiAvatarProfileDto>,
    availableCredits: Int,
    authToken: String?,
    onBack: () -> Unit,
    onCreateNewProfile: () -> Unit,
    onNavigateToSubscription: () -> Unit,
    onJobStarted: (AvatarActiveJobState) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var selectedProfileId by remember { mutableStateOf(profiles.firstOrNull()?.id ?: "") }
    LaunchedEffect(profiles) {
        if (profiles.isNotEmpty() && profiles.none { it.id == selectedProfileId }) {
            selectedProfileId = profiles.first().id
        }
    }
    val selectedProfile = profiles.find { it.id == selectedProfileId } ?: profiles.firstOrNull()

    var pickedAudio by remember { mutableStateOf<PickedBinaryFile?>(null) }
    var audioRightsAccepted by remember { mutableStateOf(false) }
    var visualDirection by remember { mutableStateOf("") }
    var jobSessionId by remember { mutableStateOf("job_${UUID.randomUUID().toString().replace("-", "").take(16)}") }
    var idempotencyKey by remember { mutableStateOf<String?>(null) }

    var quote by remember { mutableStateOf<AiAvatarQuoteDto?>(null) }
    var priceIncrease by remember { mutableStateOf<AiAvatarPriceIncreaseDto?>(null) }

    var isReadingAudio by remember { mutableStateOf(false) }
    var audioRecorderOpen by remember { mutableStateOf(false) }
    var isQuoting by remember { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    var formError by remember { mutableStateOf<String?>(null) }

    val isBusy = isReadingAudio || isQuoting || isSubmitting
    val isGateBlocked = !gate.effectiveModeAReady

    val audioPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            formError = null
            priceIncrease = null
            idempotencyKey = null
            audioRightsAccepted = false
            quote = null
            audioRecorderOpen = false
            isReadingAudio = true
            val res = readPickedAudioAsDataUrl(context, uri)
            isReadingAudio = false
            if (res.isSuccess) {
                pickedAudio = res.getOrNull()
                jobSessionId = "job_${UUID.randomUUID().toString().replace("-", "").take(16)}"
            } else {
                formError = res.exceptionOrNull()?.message ?: "Could not load selected audio track."
            }
        }
    }

    val requiredCredits = priceIncrease?.newRequiredCredits ?: quote?.creditsRequired
    val hasInsufficientCredits = requiredCredits != null && availableCredits < requiredCredits

    fun requestLiveQuote() {
        val prof = selectedProfile
        val audio = pickedAudio
        if (prof == null) {
            formError = "Please create and select an Avatar Profile first."
            return
        }
        if (audio == null && quote?.audioFileId.isNullOrBlank()) {
            formError = "Please choose an audio track first."
            return
        }
        if (!audioRightsAccepted) {
            formError = "Please accept the Audio Rights Confirmation checkbox before requesting a quote."
            return
        }
        if (isBusy || isGateBlocked) return

        scope.launch {
            isQuoting = true
            formError = null
            priceIncrease = null
            val existingAudioId = quote?.audioFileId?.takeIf { it.isNotBlank() }
            val res = repository.quoteAiAvatarModeA(
                AiAvatarQuoteRequest(
                    profileId = prof.id,
                    jobSessionId = jobSessionId,
                    audioBase64 = if (existingAudioId == null) audio?.dataUrl else null,
                    audioFileName = if (existingAudioId == null) audio?.displayName else null,
                    audioFileId = existingAudioId,
                    audioRightsAcknowledged = true,
                    visualDirection = visualDirection.trim().takeIf { it.isNotBlank() }
                )
            )
            isQuoting = false
            if (res.isSuccess) {
                quote = res.getOrNull()
            } else {
                formError = res.exceptionOrNull()?.message ?: "Could not compute live price quote."
            }
        }
    }

    fun submitLipSync(overrideConfirmedCredits: Int? = null) {
        val prof = selectedProfile
        val activeQuote = priceIncrease?.quote ?: quote
        val audio = pickedAudio
        if (prof == null) {
            formError = "Please select or create an Avatar Profile first."
            return
        }
        if (audio == null && activeQuote?.audioFileId.isNullOrBlank()) {
            formError = "Please pick an audio track first."
            return
        }
        if (!audioRightsAccepted) {
            formError = "Please confirm audio rights ownership/permission."
            return
        }
        if (isGateBlocked) {
            formError = gate.reason
            return
        }
        if (overrideConfirmedCredits == null && activeQuote == null) {
            formError = "Please tap Preview Price first so you can confirm the exact credit cost."
            return
        }
        val expectedCost = overrideConfirmedCredits ?: activeQuote!!.creditsRequired
        if (availableCredits < expectedCost) {
            formError = "Insufficient credits: need $expectedCost Credits, available balance is $availableCredits."
            return
        }
        if (isBusy) return

        val activeIdemKey = idempotencyKey ?: "android_av_${jobSessionId}_${System.currentTimeMillis()}"
        if (idempotencyKey == null) idempotencyKey = activeIdemKey

        scope.launch {
            isSubmitting = true
            formError = null
            val storedAudioId = activeQuote?.audioFileId?.takeIf { it.isNotBlank() }
            val res = repository.generateAiAvatarModeA(
                AiAvatarGenerateRequest(
                    profileId = prof.id,
                    jobSessionId = jobSessionId,
                    quoteId = activeQuote?.quoteId,
                    audioBase64 = if (storedAudioId == null) audio?.dataUrl else null,
                    audioFileName = if (storedAudioId == null) audio?.displayName else null,
                    audioFileId = storedAudioId,
                    audioRightsAcknowledged = true,
                    visualDirection = visualDirection.trim().takeIf { it.isNotBlank() },
                    confirmedCreditCost = expectedCost,
                    idempotencyKey = activeIdemKey
                )
            )
            isSubmitting = false

            if (res.isSuccess) {
                val body = res.getOrNull()!!
                val gen = body.generation!!
                priceIncrease = null
                idempotencyKey = null
                onJobStarted(
                    AvatarActiveJobState(
                        generationId = gen.id,
                        avatarProfileId = prof.id,
                        avatarName = prof.name,
                        avatarPhotoUrl = prof.resolvedPhotoUrl,
                        audioName = audio?.displayName ?: "Lip-Sync Track",
                        stage = body.stage ?: "creating_video",
                        status = gen.status,
                        providerStatus = gen.providerStatus,
                        submissionState = gen.submissionState,
                        refundStatus = gen.refundStatus,
                        creditCost = gen.creditCost ?: expectedCost,
                        rawMediaUrl = gen.resultMediaUrl,
                        errorMessage = gen.error ?: body.message
                    )
                )
            } else {
                val ex = res.exceptionOrNull() as? AppRepository.AiAvatarApiException
                if (ex?.errorCode == "PRICE_INCREASE_CONFIRMATION_REQUIRED" && ex.priceIncrease != null) {
                    ex.priceIncrease.quote?.let { quote = it }
                    priceIncrease = ex.priceIncrease
                    return@launch
                }
                if (ex == null || !shouldPreserveIdempotencyKey(ex)) {
                    idempotencyKey = null
                }
                val baseMsg = res.exceptionOrNull()?.message ?: "Could not start Lip-Sync generation."
                formError = when {
                    ex?.refunded == true || ex?.refundStatus == "refunded" ->
                        "$baseMsg Credits have been automatically refunded."
                    ex?.errorCode == "PREVIOUS_ATTEMPT_REFUND_PENDING" ->
                        "$baseMsg Previous attempt refund is finalizing."
                    else -> baseMsg
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            IconButton(onClick = onBack, enabled = !isSubmitting) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = TextPrimary)
            }
            Column {
                Text("MODE A · LIP-SYNC WITH MY AUDIO", fontSize = 16.sp, fontWeight = FontWeight.Black, color = AmberGold)
                Text("Live server quote · Full credit reservation · Private R2 video", fontSize = 11.sp, color = TextSecondary)
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        if (isGateBlocked) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.12f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
            ) {
                Text(
                    text = gate.reason,
                    color = AmberGold,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        if (formError != null) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.15f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, RoseError.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
            ) {
                Text(formError!!, color = RoseError, fontSize = 12.sp, modifier = Modifier.padding(12.dp))
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        // Step 1: Select Avatar Profile
        Text("1. Select Avatar Profile", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
        Spacer(modifier = Modifier.height(8.dp))
        if (profiles.isEmpty()) {
            Button(
                onClick = onCreateNewProfile,
                colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Create My Avatar Profile First", color = Color.Black, fontWeight = FontWeight.Bold)
            }
        } else {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(profiles) { prof ->
                    val isSelected = prof.id == selectedProfile?.id
                    Card(
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = CardSurface),
                        modifier = Modifier
                            .border(
                                width = if (isSelected) 2.dp else 1.dp,
                                color = if (isSelected) AmberGold else CardBorder,
                                shape = RoundedCornerShape(14.dp)
                            )
                            .clickable(enabled = !isBusy) {
                                selectedProfileId = prof.id
                                quote = null
                                priceIncrease = null
                                idempotencyKey = null
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            AsyncImage(
                                model = authorizedImageRequest(context, prof.resolvedPhotoUrl, authToken),
                                contentDescription = prof.name,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(CircleShape)
                            )
                            Text(
                                text = prof.name,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (isSelected) AmberGold else TextPrimary
                            )
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        // Step 2: Pick Audio Track or Record Live Audio
        Text("2. Add Your Audio", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
        Spacer(modifier = Modifier.height(8.dp))
        if (pickedAudio != null) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, EmeraldSuccess.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Icon(Icons.Default.AudioFile, contentDescription = null, tint = EmeraldSuccess, modifier = Modifier.size(24.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = pickedAudio!!.displayName,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        val durPart = pickedAudio?.durationSeconds?.let { "${it}s · " } ?: ""
                        Text(
                            text = "${durPart}${String.format("%.1f", pickedAudio!!.sizeBytes / (1024f * 1024f))} MB",
                            fontSize = 11.sp,
                            color = TextSecondary
                        )
                    }
                    Icon(Icons.Default.CheckCircle, contentDescription = null, tint = EmeraldSuccess, modifier = Modifier.size(18.dp))
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
                    .clickable(enabled = !isBusy) {
                        audioRecorderOpen = false
                        audioPicker.launch(arrayOf("audio/*"))
                    }
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(Icons.Default.FolderOpen, contentDescription = null, tint = NeonViolet, modifier = Modifier.size(26.dp))
                    Text(
                        text = if (pickedAudio != null) "Change Audio / Library" else "Upload / From Library",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = TextPrimary,
                        textAlign = TextAlign.Center
                    )
                    Text("MP3, WAV, M4A · Max 20 MB", fontSize = 10.sp, color = TextMuted, textAlign = TextAlign.Center)
                }
            }

            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(
                        width = 1.dp,
                        color = if (audioRecorderOpen) AmberGold else CardBorder,
                        shape = RoundedCornerShape(16.dp)
                    )
                    .clickable(enabled = !isBusy) { audioRecorderOpen = !audioRecorderOpen }
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(Icons.Default.Mic, contentDescription = null, tint = AmberGold, modifier = Modifier.size(26.dp))
                    Text(
                        text = if (pickedAudio != null) "Record / Re-record" else "Record Audio",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = TextPrimary,
                        textAlign = TextAlign.Center
                    )
                    Text("Voice or song via mic", fontSize = 10.sp, color = TextMuted, textAlign = TextAlign.Center)
                }
            }
        }

        if (audioRecorderOpen) {
            Spacer(modifier = Modifier.height(10.dp))
            AvatarAudioRecorderCard(
                title = "Record Audio for Lip-Sync",
                subtitle = "Record your voice or song, preview it, and re-record anytime.",
                filePrefix = "LipSync_Recording",
                useLabel = "Use Recorded Audio",
                enabled = !isBusy,
                onUseRecording = { recorded ->
                    pickedAudio = recorded
                    quote = null
                    priceIncrease = null
                    idempotencyKey = null
                    audioRightsAccepted = false
                    formError = null
                    audioRecorderOpen = false
                    jobSessionId = "job_${UUID.randomUUID().toString().replace("-", "").take(16)}"
                },
                onDismiss = { audioRecorderOpen = false }
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Per-Job Audio Rights Acknowledgement
        ConsentCheckboxCard(
            title = "Audio Rights Confirmation (Required)",
            subtitle = "I confirm this audio track or voice is my own, or that I hold all necessary rights and permissions to use it.",
            checked = audioRightsAccepted,
            enabled = !isBusy,
            onCheckedChange = {
                audioRightsAccepted = it
                formError = null
            }
        )

        Spacer(modifier = Modifier.height(12.dp))

        OutlinedTextField(
            value = visualDirection,
            onValueChange = { if (it.length <= 400) visualDirection = it },
            enabled = !isBusy,
            label = { Text("Visual Direction (Optional)", color = TextSecondary) },
            placeholder = { Text("e.g., Expressive singing mood, natural head motion", color = TextMuted) },
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary,
                focusedBorderColor = AmberGold,
                unfocusedBorderColor = CardBorder,
                focusedContainerColor = CardSurface,
                unfocusedContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(14.dp),
            maxLines = 3,
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(14.dp))

        // Step 3: Live Quote & Wallet Comparison
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("Required Credits", fontSize = 11.sp, color = TextSecondary)
                    Text(
                        text = requiredCredits?.let { "$it Credits" } ?: "Tap Preview Price",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Black,
                        color = AmberGold
                    )
                }
            }
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                    .clickable { onNavigateToSubscription() }
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("Available Balance", fontSize = 11.sp, color = TextSecondary)
                    Text(
                        text = "$availableCredits Credits",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Black,
                        color = if (hasInsufficientCredits) RoseError else EmeraldSuccess
                    )
                }
            }
        }

        if (quote != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = "Live server quote (${quote!!.creditsRequired} credits incl. platform margin) · Audit Ref: ${quote!!.audioRightsAuditRef}",
                fontSize = 10.sp,
                color = TextMuted
            )
        }

        if (hasInsufficientCredits) {
            Spacer(modifier = Modifier.height(10.dp))
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.14f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Need $requiredCredits Credits (have $availableCredits).",
                        color = RoseError,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = onNavigateToSubscription,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Get Credits", color = Color.Black, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
        }

        if (priceIncrease != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.14f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold, RoundedCornerShape(14.dp))
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Live quote changed from ${priceIncrease!!.previousCredits} to ${priceIncrease!!.newRequiredCredits} Credits. Zero credits were deducted.",
                        color = AmberGold,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Button(
                        onClick = { submitLipSync(priceIncrease!!.newRequiredCredits) },
                        enabled = !isBusy && !hasInsufficientCredits && audioRightsAccepted,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Confirm ${priceIncrease!!.newRequiredCredits} Credits & Generate",
                            color = Color.Black,
                            fontWeight = FontWeight.Black
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        OutlinedButton(
            onClick = { requestLiveQuote() },
            enabled = !isBusy && !isGateBlocked && selectedProfile != null && pickedAudio != null && audioRightsAccepted,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            if (isQuoting) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), color = AmberGold, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text(
                text = if (quote != null) "Refresh Live Quote" else "Preview Price (Live Quote)",
                color = AmberGold,
                fontWeight = FontWeight.Bold
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        val canGenerate = !isBusy && !isGateBlocked && selectedProfile != null && pickedAudio != null && audioRightsAccepted && quote != null && !hasInsufficientCredits
        Button(
            onClick = { submitLipSync() },
            enabled = canGenerate,
            colors = ButtonDefaults.buttonColors(
                containerColor = AmberGold,
                disabledContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            if (isSubmitting) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = Color.Black, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text(
                text = when {
                    isSubmitting -> "Reserving & Submitting..."
                    isGateBlocked -> "Mode A Currently Locked"
                    quote == null -> "Preview Price First"
                    hasInsufficientCredits -> "Insufficient Credits"
                    else -> "Generate Lip-Sync Video (${quote!!.creditsRequired} Credits)"
                },
                color = if (canGenerate) Color.Black else TextMuted,
                fontWeight = FontWeight.Black,
                fontSize = 14.sp
            )
        }
    }
}

@Composable
private fun SpeakScriptModeBView(
    repository: AppRepository,
    gate: AiAvatarGateStateResponse,
    profiles: List<AiAvatarProfileDto>,
    availableCredits: Int,
    authToken: String?,
    onBack: () -> Unit,
    onCreateNewProfile: () -> Unit,
    onEditProfile: (AiAvatarProfileDto) -> Unit,
    onNavigateToSubscription: () -> Unit,
    onJobStarted: (AvatarActiveJobState) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var selectedProfileId by remember { mutableStateOf(profiles.firstOrNull()?.id ?: "") }
    LaunchedEffect(profiles) {
        if (profiles.isNotEmpty() && profiles.none { it.id == selectedProfileId }) {
            selectedProfileId = profiles.first().id
        }
    }
    val selectedProfile = profiles.find { it.id == selectedProfileId } ?: profiles.firstOrNull()

    var spokenScript by remember { mutableStateOf("") }
    var voiceMode by remember { mutableStateOf("preset_ai") }
    var voiceLanguage by remember { mutableStateOf("en-IN") }
    var presetVoiceId by remember { mutableStateOf(DEFAULT_AVATAR_PRESET_VOICE_ID) }
    var voiceGenderFilter by remember { mutableStateOf("Male") }
    var voiceSpeed by remember { mutableStateOf(1.0) }
    var visualDirection by remember { mutableStateOf("") }
    var directionOpen by remember { mutableStateOf(false) }
    var audioRightsAccepted by remember { mutableStateOf(false) }
    var jobSessionId by remember { mutableStateOf("job_${UUID.randomUUID().toString().replace("-", "").take(16)}") }
    var idempotencyKey by remember { mutableStateOf<String?>(null) }

    var quote by remember { mutableStateOf<AiAvatarQuoteDto?>(null) }
    var priceIncrease by remember { mutableStateOf<AiAvatarPriceIncreaseDto?>(null) }

    var isQuoting by remember { mutableStateOf(false) }
    var isSubmitting by remember { mutableStateOf(false) }
    var formError by remember { mutableStateOf<String?>(null) }

    val isBusy = isQuoting || isSubmitting
    val selectedPresetVoice = AVATAR_PRESET_VOICES.find { it.voiceId == presetVoiceId } ?: AVATAR_PRESET_VOICES.first()
    val hasSavedVoiceSample = selectedProfile?.hasVoiceSample == true && selectedProfile.voiceConsentAccepted
    val isVoicePathReady = if (voiceMode == "preset_ai") gate.effectiveModeBPresetReady else gate.effectiveModeBMyVoiceReady
    val isGateBlocked = !gate.enabled || !gate.effectiveModeBReady || !isVoicePathReady

    val requiredCredits = priceIncrease?.newRequiredCredits ?: quote?.creditsRequired
    val hasInsufficientCredits = requiredCredits != null && availableCredits < requiredCredits
    val trimmedScript = spokenScript.trim()
    val voiceReadyForSubmission = voiceMode == "preset_ai" || hasSavedVoiceSample

    fun invalidateQuoteOnChange() {
        quote = null
        priceIncrease = null
        idempotencyKey = null
        formError = null
        jobSessionId = "job_${UUID.randomUUID().toString().replace("-", "").take(16)}"
    }

    fun requestLiveQuote() {
        val prof = selectedProfile
        if (prof == null) {
            formError = "Please create and select an Avatar Profile first."
            return
        }
        if (trimmedScript.isEmpty()) {
            formError = "Please type what your Avatar should speak (Hindi or English)."
            return
        }
        if (trimmedScript.length > MAX_AVATAR_SCRIPT_CHARS) {
            formError = "Spoken script must be $MAX_AVATAR_SCRIPT_CHARS characters or fewer."
            return
        }
        if (voiceMode == "my_voice" && !hasSavedVoiceSample) {
            formError = "Please add a private Voice Sample and accept Voice Cloning Consent on this Avatar Profile first."
            return
        }
        if (!audioRightsAccepted) {
            formError = "Please accept the Script & Voice Rights Confirmation checkbox before requesting a live quote."
            return
        }
        if (isBusy || isGateBlocked) return

        scope.launch {
            isQuoting = true
            formError = null
            priceIncrease = null
            val res = repository.quoteAiAvatarModeB(
                AiAvatarQuoteRequest(
                    mode = "speak_script",
                    profileId = prof.id,
                    jobSessionId = jobSessionId,
                    voiceMode = voiceMode,
                    voiceLanguage = voiceLanguage,
                    presetVoiceId = if (voiceMode == "preset_ai") presetVoiceId else null,
                    spokenScript = trimmedScript,
                    voiceSpeed = voiceSpeed,
                    audioRightsAcknowledged = true,
                    visualDirection = visualDirection.trim().takeIf { it.isNotBlank() }
                )
            )
            isQuoting = false
            if (res.isSuccess) {
                quote = res.getOrNull()
            } else {
                formError = res.exceptionOrNull()?.message ?: "Could not compute Mode B price quote."
            }
        }
    }

    fun submitSpeakScript(overrideConfirmedCredits: Int? = null) {
        val prof = selectedProfile
        val activeQuote = priceIncrease?.quote ?: quote
        if (prof == null) {
            formError = "Please select or create an Avatar Profile first."
            return
        }
        if (trimmedScript.isEmpty()) {
            formError = "Please enter the script your Avatar should speak."
            return
        }
        if (trimmedScript.length > MAX_AVATAR_SCRIPT_CHARS) {
            formError = "Spoken script must be $MAX_AVATAR_SCRIPT_CHARS characters or fewer."
            return
        }
        if (voiceMode == "my_voice" && !hasSavedVoiceSample) {
            formError = "Please add a Voice Sample and Voice Consent to this Avatar Profile first."
            return
        }
        if (!audioRightsAccepted) {
            formError = "Please confirm script, likeness, and voice permission before generating."
            return
        }
        if (isGateBlocked) {
            formError = if (!gate.enabled) gate.reason else "Selected Speak My Script voice path is currently unavailable on the server."
            return
        }
        if (overrideConfirmedCredits == null && activeQuote == null) {
            formError = "Please tap Preview Price first to inspect the estimated cost and max credit reserve."
            return
        }
        val expectedCost = overrideConfirmedCredits ?: activeQuote!!.creditsRequired
        if (availableCredits < expectedCost) {
            formError = "Insufficient credits: upfront reserve needs $expectedCost Credits, available balance is $availableCredits."
            return
        }
        if (isBusy) return

        val activeIdemKey = idempotencyKey ?: "android_avb_${jobSessionId}_${System.currentTimeMillis()}"
        if (idempotencyKey == null) idempotencyKey = activeIdemKey

        scope.launch {
            isSubmitting = true
            formError = null
            val res = repository.generateAiAvatarModeB(
                AiAvatarGenerateRequest(
                    mode = "speak_script",
                    profileId = prof.id,
                    jobSessionId = jobSessionId,
                    quoteId = activeQuote?.quoteId,
                    voiceMode = voiceMode,
                    voiceLanguage = voiceLanguage,
                    presetVoiceId = if (voiceMode == "preset_ai") presetVoiceId else null,
                    spokenScript = trimmedScript,
                    voiceSpeed = voiceSpeed,
                    audioRightsAcknowledged = true,
                    visualDirection = visualDirection.trim().takeIf { it.isNotBlank() },
                    confirmedCreditCost = expectedCost,
                    idempotencyKey = activeIdemKey
                )
            )
            isSubmitting = false

            if (res.isSuccess) {
                val body = res.getOrNull()!!
                val gen = body.generation!!
                priceIncrease = null
                idempotencyKey = null
                onJobStarted(
                    AvatarActiveJobState(
                        generationId = gen.id,
                        mode = "speak_script",
                        avatarProfileId = prof.id,
                        avatarName = prof.name,
                        avatarPhotoUrl = prof.resolvedPhotoUrl,
                        audioName = if (voiceMode == "my_voice") "My Voice (OmniVoice)" else selectedPresetVoice.label,
                        voiceMode = voiceMode,
                        voiceLanguage = voiceLanguage,
                        presetVoiceLabel = if (voiceMode == "preset_ai") selectedPresetVoice.label else null,
                        spokenScript = trimmedScript,
                        stage = body.stage ?: "preparing_audio",
                        status = gen.status,
                        providerStatus = gen.providerStatus,
                        submissionState = gen.submissionState,
                        refundStatus = gen.refundStatus,
                        creditCost = gen.creditCost ?: expectedCost,
                        excessRefundCredits = gen.excessRefundCredits,
                        excessRefunded = gen.excessRefunded,
                        rawMediaUrl = gen.resultMediaUrl,
                        errorMessage = gen.error ?: body.message
                    )
                )
            } else {
                val ex = res.exceptionOrNull() as? AppRepository.AiAvatarApiException
                if (ex?.errorCode == "PRICE_INCREASE_CONFIRMATION_REQUIRED" && ex.priceIncrease != null) {
                    ex.priceIncrease.quote?.let { quote = it }
                    priceIncrease = ex.priceIncrease
                    return@launch
                }
                if (ex == null || !shouldPreserveIdempotencyKey(ex)) {
                    idempotencyKey = null
                }
                val baseMsg = res.exceptionOrNull()?.message ?: "Could not start Speak My Script generation."
                formError = when {
                    ex?.refunded == true || ex?.refundStatus == "refunded" ->
                        "$baseMsg Credits have been automatically refunded."
                    ex?.errorCode == "PREVIOUS_ATTEMPT_REFUND_PENDING" ->
                        "$baseMsg Previous attempt refund is finalizing."
                    else -> baseMsg
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            IconButton(onClick = onBack, enabled = !isSubmitting) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = TextPrimary)
            }
            Column {
                Text("MODE B · SPEAK MY SCRIPT", fontSize = 16.sp, fontWeight = FontWeight.Black, color = AmberGold)
                Text("English & Hindi · AI Preset Voices or My Voice (OmniVoice)", fontSize = 11.sp, color = TextSecondary)
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        if (isGateBlocked) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.12f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
            ) {
                Text(
                    text = when {
                        !gate.enabled -> gate.reason
                        voiceMode == "preset_ai" && !gate.effectiveModeBPresetReady ->
                            "AI Preset Voice (Gemini TTS) is not configured on the server yet."
                        voiceMode == "my_voice" && !gate.effectiveModeBMyVoiceReady ->
                            "My Voice (OmniVoice) is currently unavailable on the server."
                        else -> gate.reason
                    },
                    color = AmberGold,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        if (formError != null) {
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.15f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, RoseError.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
            ) {
                Text(formError!!, color = RoseError, fontSize = 12.sp, modifier = Modifier.padding(12.dp))
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        // Step 1: Select Avatar Profile
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("1. Select Avatar Profile", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
            if (profiles.size < MAX_AVATAR_PROFILES) {
                TextButton(onClick = onCreateNewProfile, enabled = !isBusy) {
                    Text("+ New Avatar", color = AmberGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        if (profiles.isEmpty()) {
            Button(
                onClick = onCreateNewProfile,
                colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Create My Avatar Profile First", color = Color.Black, fontWeight = FontWeight.Bold)
            }
        } else {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(profiles) { prof ->
                    val isSelected = prof.id == selectedProfile?.id
                    Card(
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = CardSurface),
                        modifier = Modifier
                            .border(
                                width = if (isSelected) 2.dp else 1.dp,
                                color = if (isSelected) AmberGold else CardBorder,
                                shape = RoundedCornerShape(14.dp)
                            )
                            .clickable(enabled = !isBusy) {
                                selectedProfileId = prof.id
                                invalidateQuoteOnChange()
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            AsyncImage(
                                model = authorizedImageRequest(context, prof.resolvedPhotoUrl, authToken),
                                contentDescription = prof.name,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(CircleShape)
                            )
                            Column {
                                Text(
                                    text = prof.name,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (isSelected) AmberGold else TextPrimary
                                )
                                if (prof.hasVoiceSample && prof.voiceConsentAccepted) {
                                    Text("Voice Ready", fontSize = 10.sp, color = EmeraldSuccess, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        // Step 2: Spoken Script Input + Optional Editable Starter Intro Scripts
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("2. What should your Avatar say?", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
            Text(
                text = "${spokenScript.length} / $MAX_AVATAR_SCRIPT_CHARS",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (spokenScript.length > 480) AmberGold else TextMuted
            )
        }
        Spacer(modifier = Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = {
                    spokenScript = if (voiceLanguage == "hi-IN") AVATAR_INTRO_HI else AVATAR_INTRO_EN
                    invalidateQuoteOnChange()
                },
                enabled = !isBusy,
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = AmberGold, modifier = Modifier.size(14.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("AI Prime Studio Intro", color = AmberGold, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
            OutlinedButton(
                onClick = {
                    val altLang = if (voiceLanguage == "hi-IN") "en-IN" else "hi-IN"
                    voiceLanguage = altLang
                    spokenScript = if (altLang == "hi-IN") AVATAR_INTRO_HI else AVATAR_INTRO_EN
                    invalidateQuoteOnChange()
                },
                enabled = !isBusy,
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Text(
                    text = if (voiceLanguage == "hi-IN") "English Intro" else "हिंदी Intro",
                    color = TextPrimary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        OutlinedTextField(
            value = spokenScript,
            onValueChange = { next ->
                if (next.length <= MAX_AVATAR_SCRIPT_CHARS) {
                    spokenScript = next
                    invalidateQuoteOnChange()
                }
            },
            enabled = !isBusy,
            placeholder = {
                Text(
                    "Type your script in English or हिंदी (Devanagari) — your Avatar will speak these exact words...",
                    color = TextMuted,
                    fontSize = 12.sp
                )
            },
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = TextPrimary,
                unfocusedTextColor = TextPrimary,
                focusedBorderColor = AmberGold,
                unfocusedBorderColor = CardBorder,
                focusedContainerColor = CardSurface,
                unfocusedContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(14.dp),
            minLines = 3,
            maxLines = 5,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "Spoken verbatim by your Avatar. Only text entered here is converted into speech.",
            fontSize = 11.sp,
            color = TextMuted
        )

        Spacer(modifier = Modifier.height(14.dp))

        // Step 3: Choose Voice Mode (AI Preset Voice vs My Voice OmniVoice)
        Text("3. Choose Voice", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
        Spacer(modifier = Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            val isPreset = voiceMode == "preset_ai"
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(
                        width = if (isPreset) 2.dp else 1.dp,
                        color = if (isPreset) NeonViolet else CardBorder,
                        shape = RoundedCornerShape(14.dp)
                    )
                    .clickable(enabled = !isBusy) {
                        voiceMode = "preset_ai"
                        invalidateQuoteOnChange()
                    }
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Default.GraphicEq, contentDescription = null, tint = if (isPreset) NeonViolet else TextMuted)
                    Text("AI Preset Voice", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                    Text("English & Hindi hosts", fontSize = 10.sp, color = TextSecondary, textAlign = TextAlign.Center)
                }
            }

            val isMyVoice = voiceMode == "my_voice"
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(
                        width = if (isMyVoice) 2.dp else 1.dp,
                        color = if (isMyVoice) AmberGold else CardBorder,
                        shape = RoundedCornerShape(14.dp)
                    )
                    .clickable(enabled = !isBusy) {
                        voiceMode = "my_voice"
                        invalidateQuoteOnChange()
                    }
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Default.Mic, contentDescription = null, tint = if (isMyVoice) AmberGold else TextMuted)
                    Text("My Voice", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                    Text("Saved voice (OmniVoice)", fontSize = 10.sp, color = TextSecondary, textAlign = TextAlign.Center)
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Voice Source Sub-Panel
        Card(
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = if (voiceMode == "preset_ai") "Language" else "Script Language",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = TextSecondary
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("en-IN" to "English", "hi-IN" to "हिंदी (Hindi)").forEach { (langCode, langLabel) ->
                            val selectedLang = voiceLanguage == langCode
                            Surface(
                                color = if (selectedLang) AmberGold else ObsidianBackground,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier
                                    .border(1.dp, if (selectedLang) AmberGold else CardBorder, RoundedCornerShape(10.dp))
                                    .clickable(enabled = !isBusy) {
                                        voiceLanguage = langCode
                                        invalidateQuoteOnChange()
                                    }
                            ) {
                                Text(
                                    text = langLabel,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (selectedLang) Color.Black else TextPrimary,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                )
                            }
                        }
                    }
                }

                if (voiceMode == "preset_ai") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Studio Voices", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextSecondary)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("Male", "Female", "All").forEach { filter ->
                                val active = voiceGenderFilter == filter
                                Surface(
                                    color = if (active) NeonViolet else ObsidianBackground,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .border(1.dp, if (active) NeonViolet else CardBorder, RoundedCornerShape(8.dp))
                                        .clickable(enabled = !isBusy) { voiceGenderFilter = filter }
                                ) {
                                    Text(
                                        text = filter,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (active) Color.White else TextSecondary,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                    }
                    val filteredVoices = remember(voiceGenderFilter) {
                        if (voiceGenderFilter == "All") AVATAR_PRESET_VOICES
                        else AVATAR_PRESET_VOICES.filter { it.gender == voiceGenderFilter }
                    }
                    filteredVoices.forEach { preset ->
                        val isPresetSelected = preset.voiceId == presetVoiceId
                        Surface(
                            color = if (isPresetSelected) NeonViolet.copy(alpha = 0.16f) else ObsidianBackground,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, if (isPresetSelected) NeonViolet else CardBorder, RoundedCornerShape(12.dp))
                                .clickable(enabled = !isBusy) {
                                    presetVoiceId = preset.voiceId
                                    invalidateQuoteOnChange()
                                }
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(preset.label, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                                    Text("${preset.gender} · ${preset.tone}", fontSize = 11.sp, color = TextSecondary)
                                }
                                if (isPresetSelected) {
                                    Icon(Icons.Default.CheckCircle, contentDescription = null, tint = NeonViolet, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                } else {
                    if (selectedProfile != null && hasSavedVoiceSample) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(ObsidianBackground, RoundedCornerShape(12.dp))
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Voice Sample Ready (OmniVoice)", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = EmeraldSuccess)
                                Text(
                                    text = selectedProfile.voiceSampleName ?: "Saved Private Voice Reference",
                                    fontSize = 11.sp,
                                    color = TextPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            TextButton(
                                onClick = { onEditProfile(selectedProfile) },
                                enabled = !isBusy
                            ) {
                                Text("Change", color = AmberGold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        Text(
                            text = "Your private voice sample is sent on-demand for this script only — no permanent provider Voice ID is created.",
                            fontSize = 11.sp,
                            color = TextMuted
                        )
                    } else {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(ObsidianBackground, RoundedCornerShape(12.dp))
                                .padding(12.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("Voice Sample Needed for My Voice", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = AmberGold)
                            Text(
                                text = "Add a clear voice sample and accept Voice Cloning Consent on your Avatar Profile first.",
                                fontSize = 11.sp,
                                color = TextSecondary,
                                textAlign = TextAlign.Center
                            )
                            Button(
                                onClick = {
                                    if (selectedProfile != null) onEditProfile(selectedProfile) else onCreateNewProfile()
                                },
                                enabled = !isBusy,
                                colors = ButtonDefaults.buttonColors(containerColor = NeonViolet),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Icon(Icons.Default.Mic, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    text = if (selectedProfile != null) "Add Voice Sample" else "Create Avatar with Voice",
                                    color = Color.White,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp
                                )
                            }
                        }
                    }
                }

                // Speaking Speed
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Speed", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = TextSecondary)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        AVATAR_VOICE_SPEEDS.forEach { (speedVal, speedLabel) ->
                            val selectedSpeed = voiceSpeed == speedVal
                            Surface(
                                color = if (selectedSpeed) NeonViolet else ObsidianBackground,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .border(1.dp, if (selectedSpeed) NeonViolet else CardBorder, RoundedCornerShape(8.dp))
                                    .clickable(enabled = !isBusy) {
                                        voiceSpeed = speedVal
                                        invalidateQuoteOnChange()
                                    }
                            ) {
                                Text(
                                    text = speedLabel,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (selectedSpeed) Color.White else TextSecondary,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp)
                                )
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Optional Visual Direction (never spoken)
        Card(
            shape = RoundedCornerShape(14.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                .clickable { directionOpen = !directionOpen }
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Tune, contentDescription = null, tint = AmberGold, modifier = Modifier.size(18.dp))
                    Text("Visual Direction (Optional)", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                }
                Icon(
                    imageVector = if (directionOpen) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown,
                    contentDescription = null,
                    tint = TextSecondary
                )
            }
        }
        if (directionOpen) {
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedTextField(
                value = visualDirection,
                onValueChange = { if (it.length <= 400) visualDirection = it },
                enabled = !isBusy,
                placeholder = { Text("e.g., Warm confident smile, gentle head gestures, studio lighting", color = TextMuted, fontSize = 12.sp) },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = TextPrimary,
                    unfocusedTextColor = TextPrimary,
                    focusedBorderColor = NeonViolet,
                    unfocusedBorderColor = CardBorder,
                    focusedContainerColor = CardSurface,
                    unfocusedContainerColor = CardSurface
                ),
                shape = RoundedCornerShape(14.dp),
                maxLines = 3,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Controls facial mood and framing only — never spoken aloud.",
                fontSize = 11.sp,
                color = TextMuted
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        ConsentCheckboxCard(
            title = "Script & Voice Rights Confirmation (Required)",
            subtitle = "I confirm this script, likeness, and selected voice are permitted for AI Avatar generation.",
            checked = audioRightsAccepted,
            enabled = !isBusy,
            onCheckedChange = {
                audioRightsAccepted = it
                formError = null
            }
        )

        Spacer(modifier = Modifier.height(14.dp))

        // Live Quote Estimate + Upfront Max Reserve vs Wallet Balance
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = quote?.let { "Est. ~${it.estimatedCredits ?: it.creditsRequired} Credits" } ?: "Max Credit Reserve",
                        fontSize = 11.sp,
                        color = TextSecondary
                    )
                    Text(
                        text = requiredCredits?.let { "Reserve max $it" } ?: "Tap Preview Price",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Black,
                        color = AmberGold
                    )
                }
            }
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .weight(1f)
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                    .clickable { onNavigateToSubscription() }
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("Available Balance", fontSize = 11.sp, color = TextSecondary)
                    Text(
                        text = "$availableCredits Credits",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Black,
                        color = if (hasInsufficientCredits) RoseError else EmeraldSuccess
                    )
                }
            }
        }

        if (quote != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = EmeraldSuccess.copy(alpha = 0.1f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, EmeraldSuccess.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
            ) {
                Text(
                    text = "Est. final cost: ~${quote!!.estimatedCredits ?: quote!!.creditsRequired} Credits (Audio ${quote!!.speechCredits ?: 0} + Video ~${quote!!.estimatedVideoCredits ?: 0}). Upfront max reserve is ${quote!!.creditsRequired} Credits — any unused excess is auto-refunded when completed.",
                    fontSize = 11.sp,
                    color = EmeraldSuccess,
                    lineHeight = 15.sp,
                    modifier = Modifier.padding(10.dp)
                )
            }
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = "Rights Audit Ref: ${quote!!.audioRightsAuditRef}",
                fontSize = 10.sp,
                color = TextMuted
            )
        }

        if (hasInsufficientCredits) {
            Spacer(modifier = Modifier.height(10.dp))
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = RoseError.copy(alpha = 0.14f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Need $requiredCredits Credits upfront (have $availableCredits).",
                        color = RoseError,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = onNavigateToSubscription,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text("Get Credits", color = Color.Black, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
        }

        if (priceIncrease != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.14f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold, RoundedCornerShape(14.dp))
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Max credit reserve changed from ${priceIncrease!!.previousCredits} to ${priceIncrease!!.newRequiredCredits} Credits. Zero credits were deducted.",
                        color = AmberGold,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Button(
                        onClick = { submitSpeakScript(priceIncrease!!.newRequiredCredits) },
                        enabled = !isBusy && !hasInsufficientCredits && audioRightsAccepted,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Confirm ${priceIncrease!!.newRequiredCredits} Credits & Generate",
                            color = Color.Black,
                            fontWeight = FontWeight.Black
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        val canQuote = !isBusy && !isGateBlocked && selectedProfile != null &&
            trimmedScript.isNotEmpty() && trimmedScript.length <= MAX_AVATAR_SCRIPT_CHARS &&
            voiceReadyForSubmission && audioRightsAccepted

        OutlinedButton(
            onClick = { requestLiveQuote() },
            enabled = canQuote,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            if (isQuoting) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), color = AmberGold, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text(
                text = if (quote != null) "Refresh Live Quote" else "Preview Price (Live Quote)",
                color = if (canQuote) AmberGold else TextMuted,
                fontWeight = FontWeight.Bold
            )
        }

        Spacer(modifier = Modifier.height(10.dp))

        val canGenerate = canQuote && quote != null && !hasInsufficientCredits
        Button(
            onClick = { submitSpeakScript() },
            enabled = canGenerate,
            colors = ButtonDefaults.buttonColors(
                containerColor = AmberGold,
                disabledContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
        ) {
            if (isSubmitting) {
                CircularProgressIndicator(modifier = Modifier.size(20.dp), color = Color.Black, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text(
                text = when {
                    isSubmitting -> "Reserving & Submitting..."
                    isGateBlocked -> "Voice Path Currently Locked"
                    quote == null -> "Preview Price First"
                    hasInsufficientCredits -> "Insufficient Credits"
                    else -> "Generate Video (Reserve ${quote!!.creditsRequired} Credits)"
                },
                color = if (canGenerate) Color.Black else TextMuted,
                fontWeight = FontWeight.Black,
                fontSize = 14.sp
            )
        }
    }
}

@Composable
private fun AvatarResultView(
    repository: AppRepository,
    initialJob: AvatarActiveJobState,
    authToken: String?,
    onBack: () -> Unit,
    onRetrySameMode: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var job by remember(initialJob.generationId) { mutableStateOf(initialJob) }
    var pollError by remember { mutableStateOf<String?>(null) }
    var isManualPolling by remember { mutableStateOf(false) }
    var isPollInFlight by remember { mutableStateOf(false) }
    var showReportDialog by remember { mutableStateOf(false) }
    var reportReason by remember { mutableStateOf("Likeness or voice consent concern") }
    var reportMessage by remember { mutableStateOf<String?>(null) }

    suspend fun pollOnce(manual: Boolean) {
        if (isPollInFlight) return
        isPollInFlight = true
        if (manual) isManualPolling = true
        val res = repository.pollAiAvatarJob(job.generationId)
        if (res.isSuccess) {
            val body = res.getOrNull()!!
            val gen = body.generation
            val newStatus = body.currentStatus
            val newStage = body.stage ?: when (newStatus) {
                "completed" -> "completed"
                "failed" -> "failed"
                "submission_unknown" -> "saving_result"
                else -> job.stage
            }
            var resolvedDelivery = body.resultDeliveryUrl?.takeIf { it.isNotBlank() } ?: job.resolvedDeliveryUrl
            val rawUrl = body.rawMediaPathOrUrl ?: job.rawMediaUrl
            if (newStatus == "completed" && resolvedDelivery.isNullOrBlank() && !rawUrl.isNullOrBlank()) {
                resolvedDelivery = repository.resolveAuthorizedMediaUrl(rawUrl).getOrNull()
            }
            job = job.copy(
                stage = newStage,
                status = newStatus,
                providerStatus = body.providerStatus ?: gen?.providerStatus,
                submissionState = gen?.submissionState ?: job.submissionState,
                refundStatus = gen?.refundStatus ?: job.refundStatus,
                creditCost = gen?.creditCost ?: job.creditCost,
                excessRefundCredits = gen?.excessRefundCredits ?: job.excessRefundCredits,
                excessRefunded = gen?.excessRefunded ?: job.excessRefunded,
                rawMediaUrl = rawUrl,
                resolvedDeliveryUrl = resolvedDelivery,
                errorMessage = body.error ?: gen?.error ?: job.errorMessage
            )
            pollError = null
            if (newStatus in setOf("completed", "failed", "submission_unknown")) {
                repository.refreshProfile()
                repository.fetchMyCreations()
            }
        } else {
            pollError = res.exceptionOrNull()?.message ?: "Temporary status check delay"
        }
        isPollInFlight = false
        if (manual) isManualPolling = false
    }

    LaunchedEffect(job.generationId, job.status) {
        if (job.status == "processing") {
            while (job.status == "processing") {
                pollOnce(manual = false)
                if (job.status != "processing") break
                delay(2500L)
            }
        } else if (job.status == "completed" && job.resolvedDeliveryUrl.isNullOrBlank() && !job.rawMediaUrl.isNullOrBlank()) {
            val signed = repository.resolveAuthorizedMediaUrl(job.rawMediaUrl).getOrNull()
            if (signed != null) {
                job = job.copy(resolvedDeliveryUrl = signed)
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = TextPrimary)
                }
                Column {
                    Text(
                        text = if (job.mode == "speak_script") "AVATAR SPEAK SCRIPT RESULT" else "AVATAR LIP-SYNC RESULT",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Black,
                        color = AmberGold
                    )
                    Text(
                        text = "${job.avatarName} · ${job.creditCost ?: 0} Credits",
                        fontSize = 11.sp,
                        color = TextSecondary
                    )
                }
            }

            IconButton(onClick = { showReportDialog = true }) {
                Icon(Icons.Default.Flag, contentDescription = "Report", tint = RoseError)
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Mandatory AI-generated Transparency Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Surface(color = CardSurface, shape = RoundedCornerShape(8.dp)) {
                Text(
                    text = "AI-generated · AI Prime Studio",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = AmberGold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                )
            }
            Surface(color = CardSurface, shape = RoundedCornerShape(8.dp)) {
                Text(
                    text = "Private Studio Output",
                    fontSize = 11.sp,
                    color = NeonViolet,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        Card(
            shape = RoundedCornerShape(20.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(20.dp))
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(380.dp)
                    .background(Color.Black),
                contentAlignment = Alignment.Center
            ) {
                when {
                    job.status == "completed" && !job.resolvedDeliveryUrl.isNullOrBlank() -> {
                        val videoUrl = job.resolvedDeliveryUrl!!
                        AndroidView(
                            factory = { ctx ->
                                VideoView(ctx).apply {
                                    val controller = MediaController(ctx)
                                    controller.setAnchorView(this)
                                    setMediaController(controller)
                                    setVideoURI(Uri.parse(videoUrl))
                                    setOnPreparedListener { mp ->
                                        mp.isLooping = true
                                        start()
                                    }
                                }
                            },
                            update = { vv ->
                                if (vv.tag != videoUrl) {
                                    vv.tag = videoUrl
                                    vv.setVideoURI(Uri.parse(videoUrl))
                                    vv.start()
                                }
                            },
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    job.status == "submission_unknown" -> {
                        Column(
                            modifier = Modifier.padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.Default.Schedule, contentDescription = null, tint = AmberGold, modifier = Modifier.size(44.dp))
                            Text("Submission Verification In Progress", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                            Text(
                                text = job.errorMessage ?: "Provider request timed out before returning a job ID. Held safely in My Creations to prevent duplicate charges or retries.",
                                fontSize = 12.sp,
                                color = TextSecondary,
                                textAlign = TextAlign.Center
                            )
                        }
                    }
                    job.status == "failed" -> {
                        Column(
                            modifier = Modifier.padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.Default.Warning, contentDescription = null, tint = RoseError, modifier = Modifier.size(44.dp))
                            Text("Generation Failed", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                            Text(
                                text = job.errorMessage ?: "Provider failed to render this Avatar video.",
                                fontSize = 12.sp,
                                color = TextSecondary,
                                textAlign = TextAlign.Center
                            )
                            Surface(color = EmeraldSuccess.copy(alpha = 0.14f), shape = RoundedCornerShape(10.dp)) {
                                Text(
                                    text = when (job.refundStatus) {
                                        "refunded" -> "${job.creditCost ?: 0} Credits automatically refunded"
                                        "refund_pending" -> "Refund verification in progress — check Wallet"
                                        else -> if ((job.creditCost ?: 0) == 0) "No credits charged" else "Check Wallet for refund status"
                                    },
                                    color = EmeraldSuccess,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                )
                            }
                        }
                    }
                    else -> {
                        if (job.avatarPhotoUrl.isNotBlank()) {
                            AsyncImage(
                                model = authorizedImageRequest(context, job.avatarPhotoUrl, authToken),
                                contentDescription = job.avatarName,
                                contentScale = ContentScale.Crop,
                                alpha = 0.35f,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                        Column(
                            modifier = Modifier.padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            CircularProgressIndicator(color = AmberGold)
                            Text(
                                text = when (job.stage) {
                                    "preparing_audio" -> when {
                                        job.mode == "speak_script" && job.voiceMode == "my_voice" ->
                                            "Cloning Speech with OmniVoice..."
                                        job.mode == "speak_script" ->
                                            "Synthesizing Preset Studio Voice..."
                                        else -> "Preparing Audio..."
                                    }
                                    "saving_result" -> "Saving Private R2 Video..."
                                    else -> "Rendering Talking Avatar Video..."
                                },
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextPrimary,
                                textAlign = TextAlign.Center
                            )
                            Text("Private result will appear here and in My Creations.", fontSize = 12.sp, color = TextSecondary, textAlign = TextAlign.Center)
                        }
                    }
                }
            }
        }

        if (job.mode == "speak_script" && (!job.spokenScript.isNullOrBlank() || (job.excessRefunded == true && (job.excessRefundCredits ?: 0) > 0))) {
            Spacer(modifier = Modifier.height(10.dp))
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (job.voiceMode == "my_voice") {
                            "My Voice (OmniVoice)${job.voiceLanguage?.let { " · $it" } ?: ""}"
                        } else {
                            "${job.presetVoiceLabel ?: "AI Preset Voice"}${job.voiceLanguage?.let { " · $it" } ?: ""}"
                        },
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = AmberGold
                    )
                    if (!job.spokenScript.isNullOrBlank()) {
                        Text(
                            text = "“${job.spokenScript}”",
                            fontSize = 12.sp,
                            color = TextPrimary,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (job.excessRefunded == true && (job.excessRefundCredits ?: 0) > 0) {
                        Text(
                            text = "${job.excessRefundCredits} unused reserve Credits automatically refunded to your Wallet.",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = EmeraldSuccess
                        )
                    }
                }
            }
        }

        if (pollError != null && job.status == "processing") {
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(CardSurface, RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(pollError!!, color = AmberGold, fontSize = 12.sp, modifier = Modifier.weight(1f))
                TextButton(onClick = { scope.launch { pollOnce(manual = true) } }, enabled = !isManualPolling) {
                    Text(if (isManualPolling) "Checking..." else "Check Status Now", color = AmberGold, fontWeight = FontWeight.Bold)
                }
            }
        }

        if (job.status == "completed" && !job.resolvedDeliveryUrl.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(14.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = {
                        scope.launch {
                            val freshUrl = job.rawMediaUrl?.let {
                                repository.resolveAuthorizedMediaUrl(it).getOrNull()
                            } ?: job.resolvedDeliveryUrl!!
                            downloadMediaToDevice(context, freshUrl, "AI_Prime_Avatar_${job.generationId}.mp4")
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Default.Download, contentDescription = null, tint = Color.Black)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Save MP4", color = Color.Black, fontWeight = FontWeight.Bold)
                }

                OutlinedButton(
                    onClick = {
                        val shareIntent = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(
                                Intent.EXTRA_TEXT,
                                "Check out my AI-generated Avatar video created on AI Prime Studio! https://ai-prime-studio.ai.studio"
                            )
                        }
                        context.startActivity(Intent.createChooser(shareIntent, "Share AI Avatar Creation"))
                    },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Default.Share, contentDescription = null, tint = AmberGold)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Share", color = TextPrimary, fontWeight = FontWeight.Bold)
                }
            }
        }

        if (job.status == "failed") {
            Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = onRetrySameMode,
                colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = if (job.mode == "speak_script") "Try Another Script" else "Try Another Audio Track",
                    color = Color.Black,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        if (reportMessage != null) {
            Spacer(modifier = Modifier.height(10.dp))
            Text(reportMessage!!, color = EmeraldSuccess, fontSize = 12.sp)
        }
    }

    if (showReportDialog) {
        AlertDialog(
            onDismissRequest = { showReportDialog = false },
            containerColor = CardSurface,
            title = { Text("Report / Flag AI Avatar Output", color = TextPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Report likeness, consent, audio-rights, or quality concerns to safety review:",
                        color = TextSecondary,
                        fontSize = 12.sp
                    )
                    OutlinedTextField(
                        value = reportReason,
                        onValueChange = { reportReason = it },
                        modifier = Modifier.fillMaxWidth(),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedTextColor = TextPrimary,
                            unfocusedTextColor = TextPrimary
                        )
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        scope.launch {
                            val r = repository.reportContent(
                                generationId = job.generationId,
                                reason = reportReason
                            )
                            showReportDialog = false
                            reportMessage = if (r.isSuccess) {
                                "Safety report submitted."
                            } else {
                                r.exceptionOrNull()?.message ?: "Could not submit report."
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = AmberGold)
                ) {
                    Text("Submit Report", color = Color.Black, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showReportDialog = false }) {
                    Text("Cancel", color = TextMuted)
                }
            }
        )
    }
}

@Composable
private fun ConsentCheckboxCard(
    title: String,
    subtitle: String,
    checked: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Card(
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = CardSurface),
        modifier = Modifier
            .fillMaxWidth()
            .border(
                width = 1.dp,
                color = if (checked) EmeraldSuccess.copy(alpha = 0.7f) else AmberGold.copy(alpha = 0.6f),
                shape = RoundedCornerShape(14.dp)
            )
            .clickable(enabled = enabled) { onCheckedChange(!checked) }
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Checkbox(
                checked = checked,
                onCheckedChange = { if (enabled) onCheckedChange(it) },
                enabled = enabled,
                colors = CheckboxDefaults.colors(
                    checkedColor = AmberGold,
                    uncheckedColor = TextSecondary,
                    checkmarkColor = Color.Black
                )
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(title, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = AmberGold)
                Text(subtitle, fontSize = 11.sp, color = TextSecondary, lineHeight = 15.sp)
            }
        }
    }
}

@Composable
private fun AvatarAudioRecorderCard(
    title: String,
    subtitle: String,
    filePrefix: String,
    useLabel: String,
    enabled: Boolean,
    onUseRecording: (PickedBinaryFile) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var recorderState by remember { mutableStateOf("idle") } // idle | recording | preview
    var elapsedSeconds by remember { mutableStateOf(0) }
    var recordedFile by remember { mutableStateOf<File?>(null) }
    var recorderError by remember { mutableStateOf<String?>(null) }
    var isPlaying by remember { mutableStateOf(false) }
    var isPreparingFile by remember { mutableStateOf(false) }

    val mediaRecorderRef = remember { mutableStateOf<MediaRecorder?>(null) }
    val mediaPlayerRef = remember { mutableStateOf<MediaPlayer?>(null) }

    fun stopPlayback() {
        try {
            mediaPlayerRef.value?.stop()
        } catch (_: Exception) {}
        try {
            mediaPlayerRef.value?.release()
        } catch (_: Exception) {}
        mediaPlayerRef.value = null
        isPlaying = false
    }

    fun releaseRecorderSafely() {
        val rec = mediaRecorderRef.value ?: return
        mediaRecorderRef.value = null
        try {
            rec.stop()
        } catch (_: Exception) {}
        try {
            rec.release()
        } catch (_: Exception) {}
    }

    DisposableEffect(Unit) {
        onDispose {
            stopPlayback()
            releaseRecorderSafely()
            recordedFile?.delete()
        }
    }

    LaunchedEffect(recorderState) {
        if (recorderState == "recording") {
            while (recorderState == "recording") {
                delay(1000L)
                elapsedSeconds += 1
                if (elapsedSeconds >= MAX_AVATAR_AUDIO_SECONDS) {
                    releaseRecorderSafely()
                    recorderState = "preview"
                    break
                }
            }
        }
    }

    fun beginMicCapture() {
        if (!enabled) return
        stopPlayback()
        releaseRecorderSafely()
        recordedFile?.delete()
        recorderError = null
        elapsedSeconds = 0

        val outFile = File(context.cacheDir, "${filePrefix}_${System.currentTimeMillis()}.m4a")
        val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        try {
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioSamplingRate(44100)
            rec.setAudioEncodingBitRate(128000)
            rec.setOutputFile(outFile.absolutePath)
            rec.prepare()
            rec.start()
            mediaRecorderRef.value = rec
            recordedFile = outFile
            recorderState = "recording"
        } catch (e: Exception) {
            try { rec.release() } catch (_: Exception) {}
            outFile.delete()
            recorderState = "idle"
            recorderError = e.message ?: "Could not start microphone recording."
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            beginMicCapture()
        } else {
            recorderError = "Microphone permission was denied. Please allow mic access and tap Retry."
        }
    }

    fun startRecordingWithOnDemandPermission() {
        if (!enabled) return
        val hasMic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (hasMic) {
            beginMicCapture()
        } else {
            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    Card(
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = ObsidianBackground),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, AmberGold.copy(alpha = 0.65f), RoundedCornerShape(14.dp))
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                    Text(subtitle, fontSize = 11.sp, color = TextSecondary)
                }
                IconButton(
                    onClick = {
                        stopPlayback()
                        releaseRecorderSafely()
                        recordedFile?.delete()
                        onDismiss()
                    }
                ) {
                    Icon(Icons.Default.Close, contentDescription = "Close recorder", tint = TextMuted)
                }
            }

            if (recorderError != null) {
                Text(recorderError!!, color = RoseError, fontSize = 11.sp)
            }

            when (recorderState) {
                "idle" -> {
                    Button(
                        onClick = { startRecordingWithOnDemandPermission() },
                        enabled = enabled,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.Mic, contentDescription = null, tint = Color.Black, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = if (recorderError != null) "Retry Microphone" else "Start Recording",
                            color = Color.Black,
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp
                        )
                    }
                }
                "recording" -> {
                    Text(
                        text = "Recording… ${formatAvatarTimer(elapsedSeconds)}",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = RoseError
                    )
                    Button(
                        onClick = {
                            releaseRecorderSafely()
                            val f = recordedFile
                            if (f != null && f.exists() && f.length() > 0L) {
                                recorderState = "preview"
                            } else {
                                recorderState = "idle"
                                recorderError = "No audio captured. Please try again."
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = RoseError),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.Stop, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Stop & Preview", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
                "preview" -> {
                    val file = recordedFile
                    Text(
                        text = "Preview Ready · ${formatAvatarTimer(elapsedSeconds)}",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        color = EmeraldSuccess
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = {
                                if (isPlaying) {
                                    stopPlayback()
                                } else if (file != null && file.exists()) {
                                    try {
                                        val mp = MediaPlayer().apply {
                                            setDataSource(file.absolutePath)
                                            setOnCompletionListener { isPlaying = false }
                                            prepare()
                                            start()
                                        }
                                        mediaPlayerRef.value = mp
                                        isPlaying = true
                                    } catch (e: Exception) {
                                        recorderError = e.message ?: "Could not preview audio."
                                    }
                                }
                            },
                            enabled = !isPreparingFile,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(
                                imageVector = if (isPlaying) Icons.Default.Stop else Icons.Default.PlayArrow,
                                contentDescription = null,
                                tint = AmberGold,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(if (isPlaying) "Stop" else "Play", color = TextPrimary, fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = { startRecordingWithOnDemandPermission() },
                            enabled = !isPreparingFile,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text("Re-record", color = TextPrimary, fontSize = 12.sp)
                        }
                    }
                    Button(
                        onClick = {
                            val target = recordedFile ?: return@Button
                            stopPlayback()
                            scope.launch {
                                isPreparingFile = true
                                val name = "${filePrefix}_${System.currentTimeMillis()}.m4a"
                                val res = readRecordedAudioFileAsDataUrl(target, name)
                                isPreparingFile = false
                                if (res.isSuccess) {
                                    onUseRecording(res.getOrNull()!!)
                                } else {
                                    recorderError = res.exceptionOrNull()?.message ?: "Could not load recording."
                                }
                            }
                        },
                        enabled = enabled && !isPreparingFile,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = if (isPreparingFile) "Preparing..." else useLabel,
                            color = Color.Black,
                            fontWeight = FontWeight.Black,
                            fontSize = 12.sp
                        )
                    }
                }
            }
        }
    }
}

