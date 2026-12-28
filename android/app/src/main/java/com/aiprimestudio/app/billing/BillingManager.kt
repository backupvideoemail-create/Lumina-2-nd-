package com.aiprimestudio.app.billing

import android.app.Activity
import android.content.Context
import com.android.billingclient.api.*
import com.aiprimestudio.app.data.repository.AppRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Pure JVM-testable Google Play Billing response codes matching PBL 8.0.0.
 */
object PlayBillingResponseCodes {
    const val SERVICE_TIMEOUT = -3
    const val FEATURE_NOT_SUPPORTED = -2
    const val SERVICE_DISCONNECTED = -1
    const val OK = 0
    const val USER_CANCELED = 1
    const val SERVICE_UNAVAILABLE = 2
    const val BILLING_UNAVAILABLE = 3
    const val ITEM_UNAVAILABLE = 4
    const val DEVELOPER_ERROR = 5
    const val ERROR = 6
    const val ITEM_ALREADY_OWNED = 7
    const val ITEM_NOT_OWNED = 8
    const val NETWORK_ERROR = 12
}

/**
 * Approved Google Play catalog constants (mirroring play/approved_products.json).
 */
object ApprovedPlayCatalog {
    const val PACKAGE_NAME = "com.aiprimestudio.app"
    const val CURRENCY_INR = "INR"

    const val SUB_DOUBLE_BONANZA_WEEKLY = "sub_double_bonanza_weekly"
    const val SUB_WEEKLY_CREATOR = "sub_weekly_creator"
    const val SUB_MONTHLY_CREATOR = "sub_monthly_creator"

    const val INTRO_PRICE_MICROS = 1_000_000L
    const val INTRO_PERIOD = "P1D"
    const val INTRO_CYCLE_COUNT = 1

    const val DOUBLE_BONANZA_RECURRING_MICROS = 499_000_000L
    const val WEEKLY_CREATOR_PRICE_MICROS = 199_000_000L
    const val MONTHLY_CREATOR_PRICE_MICROS = 998_000_000L

    const val PERIOD_WEEKLY = "P1W"
    const val PERIOD_MONTHLY = "P1M"

    val TOPUP_PRICE_MICROS: Map<String, Long> = mapOf(
        "topup_49" to 49_000_000L,
        "topup_99" to 99_000_000L,
        "topup_199" to 199_000_000L,
        "topup_399" to 399_000_000L
    )

    val SUBSCRIPTION_IDS: Set<String> = setOf(
        SUB_DOUBLE_BONANZA_WEEKLY,
        SUB_WEEKLY_CREATOR,
        SUB_MONTHLY_CREATOR
    )

    const val MAX_RECONNECT_ATTEMPTS = 5
    const val BASE_RECONNECT_DELAY_MS = 1_000L
    const val MAX_RECONNECT_DELAY_MS = 30_000L
}

data class PricingPhaseSnapshot(
    val currencyCode: String,
    val priceAmountMicros: Long,
    val formattedPrice: String,
    val billingPeriod: String,
    val billingCycleCount: Int
)

data class SubscriptionOfferSnapshot(
    val offerToken: String,
    val phases: List<PricingPhaseSnapshot>
)

data class ValidatedSubscriptionPlan(
    val isValid: Boolean,
    val productId: String,
    val offerToken: String? = null,
    val primaryPrice: String = "",
    val periodSummary: String = "",
    val disclosureText: String = "",
    val ctaLabel: String = "",
    val reason: String? = null
)

data class ValidatedTopUpPack(
    val isValid: Boolean,
    val productId: String,
    val localizedPrice: String = "",
    val reason: String? = null
)

enum class BillingLaunchDecision {
    LAUNCHED,
    USER_CANCELED,
    ITEM_ALREADY_OWNED,
    FAILED
}

data class BillingLaunchOutcome(
    val decision: BillingLaunchDecision,
    val shouldRestore: Boolean,
    val message: String?
)

/**
 * Pure, unit-testable Google Play Billing validation and safety policy.
 * Never falls back to offers.first() when an approved offer is missing or mismatched.
 */
object BillingValidationPolicy {

    fun validateSubscriptionOffers(
        productId: String,
        offers: List<SubscriptionOfferSnapshot>
    ): ValidatedSubscriptionPlan {
        return when (productId) {
            ApprovedPlayCatalog.SUB_DOUBLE_BONANZA_WEEKLY -> validateDoubleBonanzaOffer(offers)
            ApprovedPlayCatalog.SUB_WEEKLY_CREATOR -> validateCreatorWeeklyOffer(offers)
            ApprovedPlayCatalog.SUB_MONTHLY_CREATOR -> validateCreatorMonthlyOffer(offers)
            else -> ValidatedSubscriptionPlan(
                isValid = false,
                productId = productId,
                reason = "Unrecognized Google Play subscription product."
            )
        }
    }

    fun validateDoubleBonanzaOffer(
        offers: List<SubscriptionOfferSnapshot>
    ): ValidatedSubscriptionPlan {
        val productId = ApprovedPlayCatalog.SUB_DOUBLE_BONANZA_WEEKLY
        if (offers.isEmpty()) {
            return ValidatedSubscriptionPlan(
                isValid = false,
                productId = productId,
                reason = "Double Bonanza ₹1 introductory offer is currently unavailable on Google Play."
            )
        }

        val matchingOffer = offers.find { offer ->
            if (offer.offerToken.isBlank() || offer.phases.size != 2) return@find false
            val introPhase = offer.phases[0]
            val recurringPhase = offer.phases[1]

            val validIntro = introPhase.currencyCode.equals(ApprovedPlayCatalog.CURRENCY_INR, ignoreCase = true) &&
                introPhase.priceAmountMicros == ApprovedPlayCatalog.INTRO_PRICE_MICROS &&
                introPhase.billingPeriod.equals(ApprovedPlayCatalog.INTRO_PERIOD, ignoreCase = true) &&
                introPhase.billingCycleCount == ApprovedPlayCatalog.INTRO_CYCLE_COUNT

            val validRecurring = recurringPhase.currencyCode.equals(ApprovedPlayCatalog.CURRENCY_INR, ignoreCase = true) &&
                recurringPhase.priceAmountMicros == ApprovedPlayCatalog.DOUBLE_BONANZA_RECURRING_MICROS &&
                recurringPhase.billingPeriod.equals(ApprovedPlayCatalog.PERIOD_WEEKLY, ignoreCase = true)

            validIntro && validRecurring
        }

        if (matchingOffer == null) {
            return ValidatedSubscriptionPlan(
                isValid = false,
                productId = productId,
                reason = "₹1 introductory offer (24 hours, then ₹499 every 7 days) is ineligible or unavailable on Google Play. Full price will not be charged without a matching offer."
            )
        }

        val introPrice = matchingOffer.phases[0].formattedPrice.ifBlank { "₹1" }
        val recurringPrice = matchingOffer.phases[1].formattedPrice.ifBlank { "₹499" }
        return ValidatedSubscriptionPlan(
            isValid = true,
            productId = productId,
            offerToken = matchingOffer.offerToken,
            primaryPrice = introPrice,
            periodSummary = "$introPrice for 24 hours, then $recurringPrice every 7 days",
            disclosureText = "$introPrice for 24 hours, then $recurringPrice every 7 days until cancelled. Paid introductory offer (not a free trial). Auto-renews. Intro credits expire after 24 hours; each verified renewal grants 400 credits valid for 7 days.",
            ctaLabel = "Start · $introPrice for 24h (then $recurringPrice/7 days)"
        )
    }

    fun validateCreatorWeeklyOffer(
        offers: List<SubscriptionOfferSnapshot>
    ): ValidatedSubscriptionPlan {
        val productId = ApprovedPlayCatalog.SUB_WEEKLY_CREATOR
        val matchingOffer = offers.find { offer ->
            if (offer.offerToken.isBlank() || offer.phases.size != 1) return@find false
            val phase = offer.phases[0]
            phase.currencyCode.equals(ApprovedPlayCatalog.CURRENCY_INR, ignoreCase = true) &&
                phase.priceAmountMicros == ApprovedPlayCatalog.WEEKLY_CREATOR_PRICE_MICROS &&
                phase.billingPeriod.equals(ApprovedPlayCatalog.PERIOD_WEEKLY, ignoreCase = true)
        }

        if (matchingOffer == null) {
            return ValidatedSubscriptionPlan(
                isValid = false,
                productId = productId,
                reason = "Creator Weekly (₹199 per 7 days) offer metadata is unavailable or mismatched on Google Play."
            )
        }

        val price = matchingOffer.phases[0].formattedPrice.ifBlank { "₹199" }
        return ValidatedSubscriptionPlan(
            isValid = true,
            productId = productId,
            offerToken = matchingOffer.offerToken,
            primaryPrice = price,
            periodSummary = "$price per 7 days",
            disclosureText = "$price per 7 days. 230 credits per paid cycle, valid for 7 days. Auto-renews until cancelled.",
            ctaLabel = "Subscribe · $price / 7 days"
        )
    }

    fun validateCreatorMonthlyOffer(
        offers: List<SubscriptionOfferSnapshot>
    ): ValidatedSubscriptionPlan {
        val productId = ApprovedPlayCatalog.SUB_MONTHLY_CREATOR
        val matchingOffer = offers.find { offer ->
            if (offer.offerToken.isBlank() || offer.phases.size != 1) return@find false
            val phase = offer.phases[0]
            phase.currencyCode.equals(ApprovedPlayCatalog.CURRENCY_INR, ignoreCase = true) &&
                phase.priceAmountMicros == ApprovedPlayCatalog.MONTHLY_CREATOR_PRICE_MICROS &&
                phase.billingPeriod.equals(ApprovedPlayCatalog.PERIOD_MONTHLY, ignoreCase = true)
        }

        if (matchingOffer == null) {
            return ValidatedSubscriptionPlan(
                isValid = false,
                productId = productId,
                reason = "Creator Monthly (₹998 per month) offer metadata is unavailable or mismatched on Google Play."
            )
        }

        val price = matchingOffer.phases[0].formattedPrice.ifBlank { "₹998" }
        return ValidatedSubscriptionPlan(
            isValid = true,
            productId = productId,
            offerToken = matchingOffer.offerToken,
            primaryPrice = price,
            periodSummary = "$price per month",
            disclosureText = "$price per month; credits valid for 30 days. 1,200 credits per paid cycle. Auto-renews monthly until cancelled.",
            ctaLabel = "Subscribe · $price / month"
        )
    }

    fun validateTopUpOffer(
        productId: String,
        currencyCode: String?,
        priceAmountMicros: Long?,
        formattedPrice: String?
    ): ValidatedTopUpPack {
        val expectedMicros = ApprovedPlayCatalog.TOPUP_PRICE_MICROS[productId]
            ?: return ValidatedTopUpPack(
                isValid = false,
                productId = productId,
                reason = "Unrecognized Google Play top-up product."
            )

        if (currencyCode.isNullOrBlank() || priceAmountMicros == null || formattedPrice.isNullOrBlank()) {
            return ValidatedTopUpPack(
                isValid = false,
                productId = productId,
                reason = "Top-up pricing is currently unavailable on Google Play."
            )
        }

        if (!currencyCode.equals(ApprovedPlayCatalog.CURRENCY_INR, ignoreCase = true) ||
            priceAmountMicros != expectedMicros
        ) {
            return ValidatedTopUpPack(
                isValid = false,
                productId = productId,
                reason = "Top-up price mismatch on Google Play ($currencyCode $priceAmountMicros). Purchase disabled safely."
            )
        }

        return ValidatedTopUpPack(
            isValid = true,
            productId = productId,
            localizedPrice = formattedPrice
        )
    }

    fun decideBillingLaunchResult(responseCode: Int, debugMessage: String?): BillingLaunchOutcome {
        return when (responseCode) {
            PlayBillingResponseCodes.OK -> BillingLaunchOutcome(
                decision = BillingLaunchDecision.LAUNCHED,
                shouldRestore = false,
                message = null
            )
            PlayBillingResponseCodes.USER_CANCELED -> BillingLaunchOutcome(
                decision = BillingLaunchDecision.USER_CANCELED,
                shouldRestore = false,
                message = "Purchase cancelled."
            )
            PlayBillingResponseCodes.ITEM_ALREADY_OWNED -> BillingLaunchOutcome(
                decision = BillingLaunchDecision.ITEM_ALREADY_OWNED,
                shouldRestore = true,
                message = "You already own this Google Play item. Restoring your purchases..."
            )
            PlayBillingResponseCodes.SERVICE_UNAVAILABLE,
            PlayBillingResponseCodes.SERVICE_DISCONNECTED,
            PlayBillingResponseCodes.NETWORK_ERROR,
            PlayBillingResponseCodes.SERVICE_TIMEOUT -> BillingLaunchOutcome(
                decision = BillingLaunchDecision.FAILED,
                shouldRestore = false,
                message = "Google Play is temporarily unavailable. Please check your connection and try again."
            )
            PlayBillingResponseCodes.BILLING_UNAVAILABLE -> BillingLaunchOutcome(
                decision = BillingLaunchDecision.FAILED,
                shouldRestore = false,
                message = "Google Play Billing is unavailable on this device or account."
            )
            else -> {
                val detail = debugMessage?.takeIf { it.isNotBlank() }?.let { ": $it" } ?: ""
                BillingLaunchOutcome(
                    decision = BillingLaunchDecision.FAILED,
                    shouldRestore = false,
                    message = "Unable to start Google Play purchase ($responseCode)$detail"
                )
            }
        }
    }

    fun isTransientBillingError(responseCode: Int): Boolean {
        return when (responseCode) {
            PlayBillingResponseCodes.SERVICE_DISCONNECTED,
            PlayBillingResponseCodes.SERVICE_UNAVAILABLE,
            PlayBillingResponseCodes.SERVICE_TIMEOUT,
            PlayBillingResponseCodes.NETWORK_ERROR,
            PlayBillingResponseCodes.ERROR -> true
            else -> false
        }
    }

    /**
     * Returns bounded exponential backoff delay in ms for 0-indexed attempt,
     * or null when retry limit is exhausted.
     */
    fun computeBoundedBackoffDelayMs(
        attempt: Int,
        maxAttempts: Int = ApprovedPlayCatalog.MAX_RECONNECT_ATTEMPTS,
        baseDelayMs: Long = ApprovedPlayCatalog.BASE_RECONNECT_DELAY_MS,
        maxDelayMs: Long = ApprovedPlayCatalog.MAX_RECONNECT_DELAY_MS
    ): Long? {
        if (attempt < 0 || attempt >= maxAttempts) return null
        val shift = attempt.coerceAtMost(10)
        return (baseDelayMs shl shift).coerceAtMost(maxDelayMs)
    }

    fun evaluateRestoreOutcome(
        subsOk: Boolean,
        inAppOk: Boolean,
        subsResponseCode: Int,
        inAppResponseCode: Int,
        foundCount: Int,
        userTriggered: Boolean
    ): String? {
        if (!subsOk || !inAppOk) {
            if (!userTriggered) return null
            val failedParts = buildList {
                if (!subsOk) add("subscriptions ($subsResponseCode)")
                if (!inAppOk) add("top-ups ($inAppResponseCode)")
            }.joinToString(" and ")
            return "Could not restore Google Play $failedParts right now. Please try again."
        }
        if (foundCount == 0 && userTriggered) {
            return "No active Google Play subscriptions or unconsumed top-ups found to restore."
        }
        return null
    }

    fun isActiveSubscriptionStatus(status: String?): Boolean {
        return when (status?.trim()?.lowercase()) {
            "active", "trialing", "grace_period", "in_grace_period", "on_hold", "account_hold" -> true
            else -> false
        }
    }

    fun resolveActiveSubscriptionConflict(
        ownedActiveProductIds: Set<String>,
        serverSubscriptionStatus: String?,
        serverSubscriptionPlanId: String?
    ): String? {
        if (ownedActiveProductIds.isNotEmpty()) {
            return "You already have an active Google Play subscription. Use Manage Subscription to review or cancel it before starting another plan."
        }
        if (isActiveSubscriptionStatus(serverSubscriptionStatus)) {
            val planLabel = serverSubscriptionPlanId?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""
            return "Your account already has an active subscription$planLabel. Please manage your existing plan before starting a new subscription."
        }
        return null
    }

    fun buildManageSubscriptionUrl(productId: String? = null): String {
        val base = "https://play.google.com/store/account/subscriptions"
        val pkg = URLEncoder.encode(ApprovedPlayCatalog.PACKAGE_NAME, "UTF-8")
        val cleanSku = productId?.trim()?.takeIf { it.isNotEmpty() }
        return if (cleanSku != null) {
            val sku = URLEncoder.encode(cleanSku, "UTF-8")
            "$base?sku=$sku&package=$pkg"
        } else {
            "$base?package=$pkg"
        }
    }
}

/**
 * Google Play Billing Manager (Play Billing Library 8.0.0 compliant).
 * Handles:
 * 1. Strict catalog & offer validation against approved INR pricing and periods.
 * 2. Safe connection setup/retry with bounded backoff and explicit error states.
 * 3. Purchase safety: immediate launchBillingFlow result checks, ITEM_ALREADY_OWNED restore,
 *    duplicate-free resume reconciliation, and concurrent-subscription prevention.
 * 4. PENDING isolation and authoritative server-side verification only.
 */
class BillingManager(
    private val context: Context,
    private val repository: AppRepository,
    private val scope: CoroutineScope
) : PurchasesUpdatedListener, BillingClientStateListener {

    private val billingClient = BillingClient.newBuilder(context)
        .setListener(this)
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .build()

    private val _isReady = MutableStateFlow(false)
    val isReady: StateFlow<Boolean> = _isReady.asStateFlow()

    private val _productDetailsList = MutableStateFlow<List<ProductDetails>>(emptyList())
    val productDetailsList: StateFlow<List<ProductDetails>> = _productDetailsList.asStateFlow()

    private val _purchaseStatus = MutableStateFlow<String?>(null)
    val purchaseStatus: StateFlow<String?> = _purchaseStatus.asStateFlow()

    private val _billingError = MutableStateFlow<String?>(null)
    val billingError: StateFlow<String?> = _billingError.asStateFlow()

    private val _isLoadingProducts = MutableStateFlow(false)
    val isLoadingProducts: StateFlow<Boolean> = _isLoadingProducts.asStateFlow()

    private val _catalogLoaded = MutableStateFlow(false)
    val catalogLoaded: StateFlow<Boolean> = _catalogLoaded.asStateFlow()

    private val _isRestoring = MutableStateFlow(false)
    val isRestoring: StateFlow<Boolean> = _isRestoring.asStateFlow()

    private val _activeOwnedSubscriptionIds = MutableStateFlow<Set<String>>(emptySet())
    val activeOwnedSubscriptionIds: StateFlow<Set<String>> = _activeOwnedSubscriptionIds.asStateFlow()

    // Deduplication map to prevent double-processing in-flight tokens
    private val processedTokens = ConcurrentHashMap.newKeySet<String>()
    private val reconnectAttempts = AtomicInteger(0)
    private val isConnecting = AtomicBoolean(false)
    private val productQueryInFlight = AtomicBoolean(false)
    private val restoreInFlight = AtomicBoolean(false)

    init {
        startConnection()
    }

    fun startConnection() {
        if (_isReady.value) return
        if (!isConnecting.compareAndSet(false, true)) return
        try {
            billingClient.startConnection(this)
        } catch (t: Throwable) {
            isConnecting.set(false)
            _isReady.value = false
            _billingError.value = "Unable to connect to Google Play Billing. Tap Retry to try again."
        }
    }

    fun retryConnectionAndProducts() {
        reconnectAttempts.set(0)
        _billingError.value = null
        if (_isReady.value) {
            queryAllProducts()
        } else {
            startConnection()
        }
    }

    fun clearStatus() {
        _purchaseStatus.value = null
    }

    fun setStatusMessage(message: String) {
        _purchaseStatus.value = message
    }

    fun buildManageSubscriptionUrl(productId: String? = null): String {
        val targetSku = productId ?: _activeOwnedSubscriptionIds.value.firstOrNull()
        return BillingValidationPolicy.buildManageSubscriptionUrl(targetSku)
    }

    override fun onBillingSetupFinished(billingResult: BillingResult) {
        isConnecting.set(false)
        if (billingResult.responseCode == BillingClient.BillingResponseCode.OK) {
            reconnectAttempts.set(0)
            _isReady.value = true
            _billingError.value = null
            queryAllProducts()
            if (!repository.token.value.isNullOrBlank() && repository.currentUser.value != null) {
                restorePurchases(userTriggered = false)
            }
        } else {
            _isReady.value = false
            _isLoadingProducts.value = false
            val code = billingResult.responseCode
            val detail = billingResult.debugMessage.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""
            _billingError.value = when (code) {
                BillingClient.BillingResponseCode.BILLING_UNAVAILABLE ->
                    "Google Play Billing is unavailable on this device or Play account."
                else ->
                    "Google Play setup failed ($code)$detail. Tap Retry to reconnect."
            }
            if (BillingValidationPolicy.isTransientBillingError(code)) {
                scheduleBoundedReconnect()
            }
        }
    }

    override fun onBillingServiceDisconnected() {
        _isReady.value = false
        isConnecting.set(false)
        scheduleBoundedReconnect()
    }

    private fun scheduleBoundedReconnect() {
        val attempt = reconnectAttempts.getAndIncrement()
        val delayMs = BillingValidationPolicy.computeBoundedBackoffDelayMs(attempt)
        if (delayMs == null) {
            _billingError.value = "Unable to reconnect to Google Play after multiple attempts. Tap Retry to reconnect."
            return
        }
        scope.launch(Dispatchers.Main) {
            delay(delayMs)
            if (!_isReady.value) {
                startConnection()
            }
        }
    }

    /**
     * Query both Subscriptions and One-Time Products using PBL 8.0.0.
     * Surfaces explicit failures instead of silently leaving UI stuck.
     */
    fun queryAllProducts() {
        if (!_isReady.value) {
            startConnection()
            return
        }
        if (!productQueryInFlight.compareAndSet(false, true)) return

        _isLoadingProducts.value = true
        _billingError.value = null

        val allFetched = mutableListOf<ProductDetails>()
        var inAppFailedCode: Int? = null
        var subFailedCode: Int? = null

        val inAppProducts = listOf(
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId("topup_49")
                .setProductType(BillingClient.ProductType.INAPP)
                .build(),
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId("topup_99")
                .setProductType(BillingClient.ProductType.INAPP)
                .build(),
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId("topup_199")
                .setProductType(BillingClient.ProductType.INAPP)
                .build(),
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId("topup_399")
                .setProductType(BillingClient.ProductType.INAPP)
                .build()
        )

        val inAppParams = QueryProductDetailsParams.newBuilder()
            .setProductList(inAppProducts)
            .build()

        billingClient.queryProductDetailsAsync(inAppParams) { inAppResult, queryResult ->
            if (inAppResult.responseCode == BillingClient.BillingResponseCode.OK && queryResult != null) {
                queryResult.productDetailsList?.let { details ->
                    allFetched.addAll(details)
                }
            } else {
                inAppFailedCode = inAppResult.responseCode
            }

            val subProducts = listOf(
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(ApprovedPlayCatalog.SUB_DOUBLE_BONANZA_WEEKLY)
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build(),
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(ApprovedPlayCatalog.SUB_WEEKLY_CREATOR)
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build(),
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(ApprovedPlayCatalog.SUB_MONTHLY_CREATOR)
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build()
            )

            val subParams = QueryProductDetailsParams.newBuilder()
                .setProductList(subProducts)
                .build()

            billingClient.queryProductDetailsAsync(subParams) { subResult, subQueryResult ->
                if (subResult.responseCode == BillingClient.BillingResponseCode.OK && subQueryResult != null) {
                    subQueryResult.productDetailsList?.let { details ->
                        allFetched.addAll(details)
                    }
                } else {
                    subFailedCode = subResult.responseCode
                }

                if (inAppFailedCode != null || subFailedCode != null) {
                    // Preserve any valid items already loaded if only one query failed
                    if (allFetched.isNotEmpty()) {
                        val merged = (_productDetailsList.value.associateBy { it.productId } +
                            allFetched.associateBy { it.productId }).values.toList()
                        _productDetailsList.value = merged
                    }
                    val parts = buildList {
                        inAppFailedCode?.let { add("top-ups ($it)") }
                        subFailedCode?.let { add("subscriptions ($it)") }
                    }.joinToString(" and ")
                    _billingError.value = "Failed to load Google Play $parts. Tap Retry to refresh prices."
                } else {
                    _productDetailsList.value = allFetched.toList()
                    _billingError.value = null
                }

                _catalogLoaded.value = true
                _isLoadingProducts.value = false
                productQueryInFlight.set(false)
            }
        }
    }

    /**
     * Converts Play ProductDetails offers into pure snapshots for strict validation.
     */
    fun validateSubscriptionProduct(productDetails: ProductDetails): ValidatedSubscriptionPlan {
        val snapshots = productDetails.subscriptionOfferDetails.orEmpty().map { offer ->
            SubscriptionOfferSnapshot(
                offerToken = offer.offerToken,
                phases = offer.pricingPhases.pricingPhaseList.map { phase ->
                    PricingPhaseSnapshot(
                        currencyCode = phase.priceCurrencyCode,
                        priceAmountMicros = phase.priceAmountMicros,
                        formattedPrice = phase.formattedPrice,
                        billingPeriod = phase.billingPeriod,
                        billingCycleCount = phase.billingCycleCount
                    )
                }
            )
        }
        return BillingValidationPolicy.validateSubscriptionOffers(
            productId = productDetails.productId,
            offers = snapshots
        )
    }

    fun validateTopUpProduct(productDetails: ProductDetails): ValidatedTopUpPack {
        val oneTime = productDetails.oneTimePurchaseOfferDetails
        return BillingValidationPolicy.validateTopUpOffer(
            productId = productDetails.productId,
            currencyCode = oneTime?.priceCurrencyCode,
            priceAmountMicros = oneTime?.priceAmountMicros,
            formattedPrice = oneTime?.formattedPrice
        )
    }

    /**
     * Strictly checks whether the approved ₹1 P1D (1-cycle) -> ₹499 P1W INR offer is available.
     */
    fun isIntroOfferAvailable(productDetails: ProductDetails): Boolean {
        if (productDetails.productId != ApprovedPlayCatalog.SUB_DOUBLE_BONANZA_WEEKLY) return true
        return validateSubscriptionProduct(productDetails).isValid
    }

    /**
     * Returns conflict message if the user already has an active subscription (Play or server).
     */
    fun getActiveSubscriptionConflict(): String? {
        val serverSub = repository.currentSubscription.value
        return BillingValidationPolicy.resolveActiveSubscriptionConflict(
            ownedActiveProductIds = _activeOwnedSubscriptionIds.value,
            serverSubscriptionStatus = serverSub?.status,
            serverSubscriptionPlanId = serverSub?.planId
        )
    }

    /**
     * Launch purchase flow for either a Subscription or a One-Time Product.
     * - Requires authenticated Google Sign-In session first.
     * - Strictly validates ProductDetails offer metadata before launching Play Billing.
     * - Prevents accidental second concurrent subscriptions without introducing unapproved proration/change policy.
     * - Checks the immediate BillingResult returned by billingClient.launchBillingFlow().
     */
    fun launchBillingFlow(
        activity: Activity,
        productDetails: ProductDetails,
        obfuscatedAccountId: String? = null
    ) {
        val currentUser = repository.currentUser.value
        val hasSession = !repository.token.value.isNullOrBlank() && currentUser != null
        if (!hasSession) {
            _purchaseStatus.value = "Sign in with Google first"
            return
        }

        if (!_isReady.value) {
            _purchaseStatus.value = "Google Play Billing is not ready yet. Reconnecting..."
            startConnection()
            return
        }

        val productDetailsParamsBuilder = BillingFlowParams.ProductDetailsParams.newBuilder()
            .setProductDetails(productDetails)

        if (productDetails.productType == BillingClient.ProductType.SUBS) {
            val conflictMessage = getActiveSubscriptionConflict()
            if (conflictMessage != null) {
                _purchaseStatus.value = conflictMessage
                return
            }

            val validated = validateSubscriptionProduct(productDetails)
            if (!validated.isValid || validated.offerToken.isNullOrBlank()) {
                _purchaseStatus.value = validated.reason
                    ?: "No valid approved offer available for this subscription on Google Play."
                return
            }
            productDetailsParamsBuilder.setOfferToken(validated.offerToken)
        } else if (productDetails.productType == BillingClient.ProductType.INAPP) {
            val validatedTopUp = validateTopUpProduct(productDetails)
            if (!validatedTopUp.isValid) {
                _purchaseStatus.value = validatedTopUp.reason
                    ?: "Top-up offer metadata is unavailable or mismatched on Google Play."
                return
            }
        } else {
            _purchaseStatus.value = "Unsupported Google Play product type."
            return
        }

        val billingFlowParamsBuilder = BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(listOf(productDetailsParamsBuilder.build()))

        val accountBindingId = (obfuscatedAccountId ?: currentUser?.id)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.take(64)
        if (accountBindingId != null) {
            billingFlowParamsBuilder.setObfuscatedAccountId(accountBindingId)
        }

        val launchResult = billingClient.launchBillingFlow(activity, billingFlowParamsBuilder.build())
        val outcome = BillingValidationPolicy.decideBillingLaunchResult(
            responseCode = launchResult.responseCode,
            debugMessage = launchResult.debugMessage
        )
        if (outcome.message != null) {
            _purchaseStatus.value = outcome.message
        }
        if (outcome.shouldRestore) {
            restorePurchases(userTriggered = false)
        }
    }

    /**
     * Deduplicated refresh helper safe to call from Lifecycle ON_RESUME.
     */
    fun refreshOnResume() {
        if (!_isReady.value) return
        if (repository.token.value.isNullOrBlank() || repository.currentUser.value == null) return
        restorePurchases(userTriggered = false)
    }

    /**
     * Restores active subscriptions and unconsumed top-ups from Google Play.
     * Deduplicates concurrent requests and waits for both SUBS and INAPP queries to complete.
     */
    fun restorePurchases(userTriggered: Boolean = true) {
        if (!_isReady.value) {
            startConnection()
            if (userTriggered) {
                _purchaseStatus.value = "Connecting to Google Play..."
            }
            return
        }
        if (repository.token.value.isNullOrBlank() || repository.currentUser.value == null) {
            if (userTriggered) {
                _purchaseStatus.value = "Sign in with Google first"
            }
            return
        }
        if (!restoreInFlight.compareAndSet(false, true)) {
            return
        }

        _isRestoring.value = true
        if (userTriggered) {
            _purchaseStatus.value = "Checking Google Play purchases..."
        }

        val remainingQueries = AtomicInteger(2)
        val foundCount = AtomicInteger(0)
        val discoveredActiveSubs = ConcurrentHashMap.newKeySet<String>()
        val subsOk = AtomicBoolean(false)
        val inAppOk = AtomicBoolean(false)
        val subsCode = AtomicInteger(PlayBillingResponseCodes.ERROR)
        val inAppCode = AtomicInteger(PlayBillingResponseCodes.ERROR)

        fun finishOneQuery() {
            if (remainingQueries.decrementAndGet() == 0) {
                if (subsOk.get()) {
                    _activeOwnedSubscriptionIds.value = discoveredActiveSubs.toSet()
                }
                _isRestoring.value = false
                restoreInFlight.set(false)
                val outcomeMessage = BillingValidationPolicy.evaluateRestoreOutcome(
                    subsOk = subsOk.get(),
                    inAppOk = inAppOk.get(),
                    subsResponseCode = subsCode.get(),
                    inAppResponseCode = inAppCode.get(),
                    foundCount = foundCount.get(),
                    userTriggered = userTriggered
                )
                if (outcomeMessage != null) {
                    _purchaseStatus.value = outcomeMessage
                }
            }
        }

        scope.launch(Dispatchers.IO) {
            val subsParams = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.SUBS)
                .build()

            billingClient.queryPurchasesAsync(subsParams) { result, purchases ->
                subsCode.set(result.responseCode)
                val isOk = result.responseCode == BillingClient.BillingResponseCode.OK
                subsOk.set(isOk)
                if (isOk) {
                    for (purchase in purchases) {
                        if (purchase.purchaseState == Purchase.PurchaseState.PURCHASED) {
                            discoveredActiveSubs.addAll(
                                purchase.products.filter { it in ApprovedPlayCatalog.SUBSCRIPTION_IDS }
                            )
                        }
                        foundCount.incrementAndGet()
                        handlePurchase(purchase)
                    }
                }
                finishOneQuery()
            }

            val inAppParams = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build()

            billingClient.queryPurchasesAsync(inAppParams) { result, purchases ->
                inAppCode.set(result.responseCode)
                val isOk = result.responseCode == BillingClient.BillingResponseCode.OK
                inAppOk.set(isOk)
                if (isOk) {
                    for (purchase in purchases) {
                        foundCount.incrementAndGet()
                        handlePurchase(purchase)
                    }
                }
                finishOneQuery()
            }
        }
    }

    override fun onPurchasesUpdated(billingResult: BillingResult, purchases: List<Purchase>?) {
        if (billingResult.responseCode == BillingClient.BillingResponseCode.OK && purchases != null) {
            for (purchase in purchases) {
                handlePurchase(purchase)
            }
            return
        }

        val outcome = BillingValidationPolicy.decideBillingLaunchResult(
            responseCode = billingResult.responseCode,
            debugMessage = billingResult.debugMessage
        )
        if (outcome.message != null) {
            _purchaseStatus.value = outcome.message
        }
        if (outcome.shouldRestore) {
            restorePurchases(userTriggered = false)
        }
    }

    private fun handlePurchase(purchase: Purchase) {
        if (purchase.purchaseState == Purchase.PurchaseState.PURCHASED) {
            if (repository.token.value.isNullOrBlank() || repository.currentUser.value == null) {
                _purchaseStatus.value = "Sign in with Google first"
                return
            }

            val token = purchase.purchaseToken
            if (processedTokens.contains(token)) {
                return
            }
            processedTokens.add(token)

            val productId = purchase.products.firstOrNull()
            if (productId.isNullOrBlank()) {
                processedTokens.remove(token)
                _purchaseStatus.value = "Purchase verification error: missing product ID on Google Play purchase."
                return
            }

            scope.launch(Dispatchers.IO) {
                _purchaseStatus.value = "Verifying purchase with server..."
                var result = repository.verifyGooglePlayPurchase(
                    productId = productId,
                    purchaseToken = purchase.purchaseToken,
                    orderId = purchase.orderId
                )

                val firstPlayError = result.exceptionOrNull() as? AppRepository.PlayVerificationException
                if (result.isFailure && firstPlayError?.retryable == true) {
                    _purchaseStatus.value = if (firstPlayError.acknowledgementPending || firstPlayError.consumptionPending) {
                        "Waiting for Google Play confirmation, retrying..."
                    } else {
                        "Verification delayed, retrying..."
                    }
                    delay(1500L)
                    result = repository.verifyGooglePlayPurchase(
                        productId = productId,
                        purchaseToken = purchase.purchaseToken,
                        orderId = purchase.orderId
                    )
                }

                if (result.isSuccess) {
                    val verifyResp = result.getOrNull()
                    val isTopUp = productId.startsWith("topup_")
                    val alreadyServerConsumed = verifyResp?.serverConsumed == true
                    val alreadyServerAcknowledged = verifyResp?.serverAcknowledged == true

                    if (!isTopUp && productId in ApprovedPlayCatalog.SUBSCRIPTION_IDS) {
                        _activeOwnedSubscriptionIds.value = _activeOwnedSubscriptionIds.value + productId
                    }

                    if (isTopUp) {
                        if (alreadyServerConsumed) {
                            _purchaseStatus.value = "Success! Credits synced."
                        } else {
                            // Server has not marked consumed yet: finalize local Play BillingClient consume
                            val consumeParams = ConsumeParams.newBuilder()
                                .setPurchaseToken(purchase.purchaseToken)
                                .build()
                            billingClient.consumeAsync(consumeParams) { consumeResult, _ ->
                                if (consumeResult.responseCode == BillingClient.BillingResponseCode.OK ||
                                    consumeResult.responseCode == BillingClient.BillingResponseCode.ITEM_NOT_OWNED
                                ) {
                                    _purchaseStatus.value = "Success! Credits synced."
                                } else {
                                    processedTokens.remove(token)
                                    _purchaseStatus.value = "Credits verified on server, but Play consume sync returned (${consumeResult.responseCode}). Tap Restore Purchases to resync."
                                }
                            }
                        }
                    } else if (!purchase.isAcknowledged && !alreadyServerAcknowledged) {
                        // Auto-renewing subscriptions: finalize Play BillingClient acknowledgement only when not already acked server-side
                        val acknowledgePurchaseParams = AcknowledgePurchaseParams.newBuilder()
                            .setPurchaseToken(purchase.purchaseToken)
                            .build()
                        billingClient.acknowledgePurchase(acknowledgePurchaseParams) { ackResult ->
                            if (ackResult.responseCode == BillingClient.BillingResponseCode.OK) {
                                _purchaseStatus.value = "Success! Credits synced."
                            } else {
                                processedTokens.remove(token)
                                _purchaseStatus.value = "Purchase verified, awaiting Google Play acknowledgement (${ackResult.responseCode}). Tap Restore Purchases to finalize."
                            }
                        }
                    } else {
                        _purchaseStatus.value = "Success! Credits synced."
                    }
                } else {
                    processedTokens.remove(token)
                    val err = result.exceptionOrNull()
                    val playErr = err as? AppRepository.PlayVerificationException
                    _purchaseStatus.value = when {
                        playErr?.reconciliationRequired == true ->
                            "Payment recorded and queued for credit reconciliation. Please tap Restore Purchases shortly or contact support."
                        else -> "Verification error: ${err?.message ?: "Verification failed"}"
                    }
                }
            }
        } else if (purchase.purchaseState == Purchase.PurchaseState.PENDING) {
            _purchaseStatus.value = "Payment is pending Google Play processing. Credits will activate once confirmed."
        } else {
            _purchaseStatus.value = "Purchase status is not completed (${purchase.purchaseState}). Please retry or check Google Play."
        }
    }
}
