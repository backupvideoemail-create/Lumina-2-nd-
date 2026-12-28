package com.aiprimestudio.app.ui.screens

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.ProductDetails
import com.aiprimestudio.app.billing.ApprovedPlayCatalog
import com.aiprimestudio.app.billing.BillingManager
import com.aiprimestudio.app.billing.BillingValidationPolicy
import com.aiprimestudio.app.billing.PricingPhaseSnapshot
import com.aiprimestudio.app.billing.SubscriptionOfferSnapshot
import com.aiprimestudio.app.data.repository.AppRepository
import com.aiprimestudio.app.ui.theme.*

data class PlayPlan(
    val id: String,
    val title: String,
    val price: String,
    val priceValue: Int,
    val period: String,
    val credits: Int,
    val creditSubtitle: String,
    val badge: String?,
    val isPopular: Boolean = false,
    val disclosureText: String
)

data class PlayTopUpPack(
    val id: String,
    val title: String,
    val credits: Int,
    val fallbackPrice: String,
    val badge: String? = null
)

private data class ResolvedPlaySubDisplay(
    val primaryPrice: String,
    val periodSummary: String,
    val disclosureText: String,
    val ctaLabel: String,
    val isOfferValid: Boolean,
    val validationError: String? = null
)

private fun resolvePlaySubscriptionDisplay(
    productDetails: ProductDetails?,
    plan: PlayPlan
): ResolvedPlaySubDisplay {
    if (productDetails == null) {
        return ResolvedPlaySubDisplay(
            primaryPrice = plan.price,
            periodSummary = plan.period,
            disclosureText = plan.disclosureText,
            ctaLabel = "Loading Google Play offer...",
            isOfferValid = false,
            validationError = null
        )
    }

    val offerSnapshots = productDetails.subscriptionOfferDetails.orEmpty().map { offer ->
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
    val validated = BillingValidationPolicy.validateSubscriptionOffers(plan.id, offerSnapshots)

    if (!validated.isValid) {
        return ResolvedPlaySubDisplay(
            primaryPrice = "Unavailable",
            periodSummary = plan.period,
            disclosureText = validated.reason ?: plan.disclosureText,
            ctaLabel = if (plan.id == ApprovedPlayCatalog.SUB_DOUBLE_BONANZA_WEEKLY) {
                "Intro Offer Unavailable"
            } else {
                "Offer Unavailable"
            },
            isOfferValid = false,
            validationError = validated.reason
        )
    }

    return ResolvedPlaySubDisplay(
        primaryPrice = validated.primaryPrice.ifBlank { plan.price },
        periodSummary = validated.periodSummary.ifBlank { plan.period },
        disclosureText = validated.disclosureText.ifBlank { plan.disclosureText },
        ctaLabel = validated.ctaLabel.ifBlank { "Subscribe on Google Play" },
        isOfferValid = true,
        validationError = null
    )
}

@Composable
fun SubscriptionScreen(
    repository: AppRepository,
    billingManager: BillingManager,
    onNavigateToProfile: () -> Unit = {}
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val user by repository.currentUser.collectAsState()
    val authToken by repository.token.collectAsState()
    val currentSubscription by repository.currentSubscription.collectAsState()
    val isBillingReady by billingManager.isReady.collectAsState()
    val isLoadingProducts by billingManager.isLoadingProducts.collectAsState()
    val catalogLoaded by billingManager.catalogLoaded.collectAsState()
    val billingError by billingManager.billingError.collectAsState()
    val isRestoring by billingManager.isRestoring.collectAsState()
    val activeOwnedSubscriptionIds by billingManager.activeOwnedSubscriptionIds.collectAsState()
    val productDetailsList by billingManager.productDetailsList.collectAsState()
    val purchaseStatus by billingManager.purchaseStatus.collectAsState()

    val isSignedIn = user != null && !authToken.isNullOrBlank()

    var selectedPlanId by rememberSaveable { mutableStateOf("sub_double_bonanza_weekly") }
    var guestWarning by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(isSignedIn) {
        if (isSignedIn) {
            guestWarning = null
        }
    }

    val plans = listOf(
        PlayPlan(
            id = "sub_double_bonanza_weekly",
            title = "Double Bonanza",
            price = "₹1",
            priceValue = 1,
            period = "₹1 for 24 hours, then ₹499 every 7 days",
            credits = 40,
            creditSubtitle = "40 credits for 24h, then 400 credits / 7 days",
            badge = "INTRO OFFER",
            isPopular = true,
            disclosureText = "₹1 for 24 hours, then ₹499 every 7 days until cancelled. Paid introductory offer (not a free trial). Auto-renews. Intro credits expire after 24 hours; each verified renewal grants 400 credits valid for 7 days."
        ),
        PlayPlan(
            id = "sub_weekly_creator",
            title = "Creator Weekly",
            price = "₹199",
            priceValue = 199,
            period = "₹199 per 7 days",
            credits = 230,
            creditSubtitle = "230 credits per paid cycle, valid for 7 days",
            badge = "WEEKLY",
            disclosureText = "₹199 per 7 days. 230 credits per paid cycle, valid for 7 days. Auto-renews until cancelled."
        ),
        PlayPlan(
            id = "sub_monthly_creator",
            title = "Creator Monthly",
            price = "₹998",
            priceValue = 998,
            period = "₹998 per month",
            credits = 1200,
            creditSubtitle = "1,200 credits per paid cycle, valid for 30 days",
            badge = "BEST VALUE",
            disclosureText = "₹998 per month; credits valid for 30 days. 1,200 credits per paid cycle. Auto-renews monthly until cancelled."
        )
    )

    val topUpPacks = listOf(
        PlayTopUpPack(
            id = "topup_49",
            title = "Starter Top-Up",
            credits = 45,
            fallbackPrice = "₹49",
            badge = "QUICK"
        ),
        PlayTopUpPack(
            id = "topup_99",
            title = "Creator Top-Up",
            credits = 95,
            fallbackPrice = "₹99",
            badge = "POPULAR"
        ),
        PlayTopUpPack(
            id = "topup_199",
            title = "Power Top-Up",
            credits = 200,
            fallbackPrice = "₹199",
            badge = "RECOMMENDED"
        ),
        PlayTopUpPack(
            id = "topup_399",
            title = "Studio Top-Up",
            credits = 420,
            fallbackPrice = "₹399",
            badge = "BEST VALUE"
        )
    )

    val activeSubscriptionConflict = BillingValidationPolicy.resolveActiveSubscriptionConflict(
        ownedActiveProductIds = activeOwnedSubscriptionIds,
        serverSubscriptionStatus = currentSubscription?.status,
        serverSubscriptionPlanId = currentSubscription?.planId
    )

    val currentSelectedPlan = plans.find { it.id == selectedPlanId } ?: plans[0]
    val matchingProduct = productDetailsList.find {
        it.productId == selectedPlanId && it.productType == BillingClient.ProductType.SUBS
    }
    val selectedDisplay = resolvePlaySubscriptionDisplay(matchingProduct, currentSelectedPlan)

    fun openManageSubscriptions(productId: String? = null) {
        val url = billingManager.buildManageSubscriptionUrl(productId)
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            billingManager.setStatusMessage("Open Google Play Store > Payments & Subscriptions to manage your plan.")
        } catch (_: Throwable) {
            billingManager.setStatusMessage("Unable to open Google Play Subscriptions right now.")
        }
    }

    fun handlePurchaseLaunch(productDetails: ProductDetails) {
        if (!isSignedIn) {
            guestWarning = "Sign in with Google first"
            billingManager.setStatusMessage("Sign in with Google first")
            onNavigateToProfile()
            return
        }
        if (activity != null) {
            guestWarning = null
            billingManager.launchBillingFlow(
                activity = activity,
                productDetails = productDetails,
                obfuscatedAccountId = user?.id?.take(64)
            )
        } else {
            billingManager.setStatusMessage("Unable to open Google Play checkout from this screen.")
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBackground)
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            text = "AI PRIME VIP ACCESS",
            fontSize = 22.sp,
            fontWeight = FontWeight.Black,
            color = AmberGold,
            letterSpacing = 1.sp
        )
        Text(
            text = "Unlock Ultra 4K Viral Reels & Face Swap",
            fontSize = 12.sp,
            color = TextSecondary,
            textAlign = TextAlign.Center
        )

        if (!isSignedIn) {
            Spacer(modifier = Modifier.height(14.dp))
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = AmberGold.copy(alpha = 0.12f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, AmberGold.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Person,
                            contentDescription = null,
                            tint = AmberGold,
                            modifier = Modifier.size(20.dp)
                        )
                        Column {
                            Text(
                                text = "Sign in with Google first",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = AmberGold
                            )
                            Text(
                                text = "Link your Google account so credits and VIP access sync safely.",
                                fontSize = 11.sp,
                                color = TextSecondary
                            )
                        }
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = onNavigateToProfile,
                        colors = ButtonDefaults.buttonColors(containerColor = AmberGold),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Text(
                            text = "Sign In",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color.Black
                        )
                    }
                }
            }
        }

        if (billingError != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFF3A1D1D)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, Color(0xFFE57373).copy(alpha = 0.7f), RoundedCornerShape(12.dp))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = billingError ?: "",
                        fontSize = 11.sp,
                        color = Color(0xFFFFCDD2),
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    TextButton(onClick = { billingManager.retryConnectionAndProducts() }) {
                        Icon(
                            imageVector = Icons.Default.Refresh,
                            contentDescription = "Retry",
                            tint = AmberGold,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "Retry",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = AmberGold
                        )
                    }
                }
            }
        }

        if (isSignedIn && activeSubscriptionConflict != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = EmeraldSuccess.copy(alpha = 0.12f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, EmeraldSuccess.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Active Subscription Detected",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = EmeraldSuccess
                    )
                    Text(
                        text = activeSubscriptionConflict,
                        fontSize = 11.sp,
                        color = TextPrimary,
                        lineHeight = 15.sp
                    )
                    OutlinedButton(
                        onClick = { openManageSubscriptions() },
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text(
                            text = "Manage Subscription on Google Play",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = AmberGold
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        // Feature list
        val features = listOf(
            "Ultra 4K HDR Reel Export",
            "500+ Trending Instagram Reels Templates",
            "Instant Face Swap with Zero Distortion",
            "No Watermarks on Any Video",
            "Priority GPU Processing Queue"
        )

        Card(
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
                .padding(12.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                features.forEach { feature ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.CheckCircle,
                            contentDescription = null,
                            tint = EmeraldSuccess,
                            modifier = Modifier.size(16.dp)
                        )
                        Text(
                            text = feature,
                            fontSize = 12.sp,
                            color = TextPrimary
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(20.dp))

        // Subscription Plans Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "RECURRING VIP PLANS",
                fontSize = 13.sp,
                fontWeight = FontWeight.ExtraBold,
                color = TextPrimary,
                letterSpacing = 0.8.sp
            )
            Text(
                text = "Auto-Renewing",
                fontSize = 11.sp,
                color = TextMuted
            )
        }

        Spacer(modifier = Modifier.height(8.dp))

        // Plan Selection Cards (strictly validated against Google Play ProductDetails)
        plans.forEach { plan ->
            val isSelected = plan.id == selectedPlanId
            val borderColor = if (isSelected) AmberPrimary else CardBorder
            val planProduct = productDetailsList.find {
                it.productId == plan.id && it.productType == BillingClient.ProductType.SUBS
            }
            val planValidated = planProduct?.let { billingManager.validateSubscriptionProduct(it) }
            val planDisplay = resolvePlaySubscriptionDisplay(planProduct, plan)

            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(
                    containerColor = if (isSelected) CardSurface else CardSurface.copy(alpha = 0.5f)
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 6.dp)
                    .border(if (isSelected) 2.dp else 1.dp, borderColor, RoundedCornerShape(16.dp))
                    .clickable { selectedPlanId = plan.id }
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = plan.title,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextPrimary
                            )
                            if (plan.badge != null) {
                                Spacer(modifier = Modifier.width(8.dp))
                                Surface(
                                    color = AmberGold,
                                    shape = RoundedCornerShape(4.dp)
                                ) {
                                    Text(
                                        text = plan.badge,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Black,
                                        color = Color.Black,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                            }
                        }

                        Text(
                            text = plan.creditSubtitle,
                            fontSize = 12.sp,
                            color = EmeraldSuccess,
                            fontWeight = FontWeight.SemiBold
                        )

                        Text(
                            text = planDisplay.periodSummary,
                            fontSize = 11.sp,
                            color = TextSecondary
                        )

                        if (catalogLoaded && planValidated != null && !planValidated.isValid) {
                            Text(
                                text = "Offer unavailable for this account or price mismatch",
                                fontSize = 10.sp,
                                color = Color(0xFFFFAB91)
                            )
                        }
                    }

                    Text(
                        text = planDisplay.primaryPrice,
                        fontSize = if (planDisplay.primaryPrice == "Unavailable") 13.sp else 22.sp,
                        fontWeight = FontWeight.Black,
                        color = if (isSelected && planDisplay.isOfferValid) AmberGold else TextPrimary
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        // Prominent Google Play Billing Disclosure Box
        Card(
            shape = RoundedCornerShape(12.dp),
            colors = CardDefaults.cardColors(containerColor = CardSurface.copy(alpha = 0.8f)),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(12.dp))
                .padding(10.dp)
        ) {
            Text(
                text = selectedDisplay.disclosureText,
                fontSize = 11.sp,
                color = TextSecondary,
                textAlign = TextAlign.Center,
                lineHeight = 15.sp,
                modifier = Modifier.fillMaxWidth()
            )
        }

        Spacer(modifier = Modifier.height(16.dp))

        val isIntroEligible = if (selectedPlanId == "sub_double_bonanza_weekly" && matchingProduct != null) {
            billingManager.isIntroOfferAvailable(matchingProduct)
        } else {
            selectedDisplay.isOfferValid
        }

        // Google Play Subscription Purchase CTA (guarded by Google Sign-In, strict validation, and active-sub check)
        val subButtonReady = !isSignedIn || (
            isBillingReady &&
                matchingProduct != null &&
                selectedDisplay.isOfferValid &&
                isIntroEligible &&
                activeSubscriptionConflict == null
            )

        val subButtonLabel = when {
            !isSignedIn -> "Sign in with Google first"
            activeSubscriptionConflict != null -> "Manage Existing Subscription"
            !isBillingReady || isLoadingProducts -> "Connecting to Google Play..."
            matchingProduct == null -> if (billingError != null) "Play Catalog Unavailable" else "Plan Unavailable on Google Play"
            selectedPlanId == "sub_double_bonanza_weekly" && !isIntroEligible -> "₹1 Intro Offer Unavailable"
            !selectedDisplay.isOfferValid -> "Offer Unavailable on Google Play"
            else -> selectedDisplay.ctaLabel
        }

        Button(
            onClick = {
                if (!isSignedIn) {
                    guestWarning = "Sign in with Google first"
                    billingManager.setStatusMessage("Sign in with Google first")
                    onNavigateToProfile()
                } else if (matchingProduct != null && subButtonReady) {
                    handlePurchaseLaunch(matchingProduct)
                }
            },
            enabled = subButtonReady,
            colors = ButtonDefaults.buttonColors(
                containerColor = AmberGold,
                disabledContainerColor = CardSurface
            ),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Lock,
                    contentDescription = null,
                    tint = if (subButtonReady) Color.Black else TextMuted
                )
                Text(
                    text = subButtonLabel,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Black,
                    color = if (subButtonReady) Color.Black else TextMuted,
                    textAlign = TextAlign.Center
                )
            }
        }

        if (guestWarning != null || purchaseStatus != null) {
            Spacer(modifier = Modifier.height(12.dp))
            Text(
                text = guestWarning ?: purchaseStatus!!,
                fontSize = 12.sp,
                color = AmberGold,
                textAlign = TextAlign.Center
            )
        }

        Spacer(modifier = Modifier.height(22.dp))
        HorizontalDivider(color = CardBorder, thickness = 1.dp)
        Spacer(modifier = Modifier.height(20.dp))

        // Separated One-Time Credit Top-Ups Section
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Bolt,
                    contentDescription = null,
                    tint = AmberGold,
                    modifier = Modifier.size(18.dp)
                )
                Text(
                    text = "Buy Credits / Top-Up",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Black,
                    color = AmberGold
                )
            }
            Text(
                text = "Never Expires",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = EmeraldSuccess
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = "One-time credit packs (no auto-renewal). Top-up credits never expire.",
            fontSize = 11.sp,
            color = TextSecondary,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(modifier = Modifier.height(12.dp))

        topUpPacks.forEach { pack ->
            val matchingTopUp = productDetailsList.find {
                it.productId == pack.id && it.productType == BillingClient.ProductType.INAPP
            }
            val validatedTopUp = matchingTopUp?.let { billingManager.validateTopUpProduct(it) }
            val localizedPrice = matchingTopUp?.oneTimePurchaseOfferDetails?.formattedPrice
            val isTopUpValid = matchingTopUp != null && validatedTopUp?.isValid == true
            val canPurchaseTopUp = if (!isSignedIn) {
                true
            } else {
                isBillingReady && isTopUpValid && activity != null
            }

            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = CardSurface),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 5.dp)
                    .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "${pack.credits} Credits",
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                color = TextPrimary
                            )
                            if (pack.badge != null) {
                                Spacer(modifier = Modifier.width(8.dp))
                                Surface(
                                    color = AmberGold.copy(alpha = 0.2f),
                                    shape = RoundedCornerShape(4.dp)
                                ) {
                                    Text(
                                        text = pack.badge,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = AmberGold,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                            }
                        }
                        Text(
                            text = "${pack.title} · One-time · Credits never expire",
                            fontSize = 11.sp,
                            color = TextSecondary
                        )
                        if (matchingTopUp != null && !isTopUpValid) {
                            Text(
                                text = "Price unavailable or mismatch on Google Play",
                                fontSize = 10.sp,
                                color = Color(0xFFFFAB91)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.width(10.dp))

                    Button(
                        onClick = {
                            if (!isSignedIn) {
                                guestWarning = "Sign in with Google first"
                                billingManager.setStatusMessage("Sign in with Google first")
                                onNavigateToProfile()
                            } else if (matchingTopUp != null && isTopUpValid) {
                                handlePurchaseLaunch(matchingTopUp)
                            }
                        },
                        enabled = canPurchaseTopUp,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AmberGold,
                            disabledContainerColor = ObsidianBackground
                        ),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = when {
                                !isSignedIn -> "Sign In · ${localizedPrice ?: pack.fallbackPrice}"
                                !isBillingReady || isLoadingProducts -> "${pack.fallbackPrice} · Syncing"
                                matchingTopUp == null -> "Unavailable"
                                !isTopUpValid -> "Unavailable"
                                else -> "Buy ${localizedPrice ?: validatedTopUp?.localizedPrice ?: pack.fallbackPrice}"
                            },
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Black,
                            color = if (canPurchaseTopUp) Color.Black else TextMuted
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            TextButton(
                enabled = !isRestoring,
                onClick = {
                    if (!isSignedIn) {
                        guestWarning = "Sign in with Google first"
                        billingManager.setStatusMessage("Sign in with Google first")
                        onNavigateToProfile()
                    } else {
                        billingManager.restorePurchases(userTriggered = true)
                    }
                }
            ) {
                Text(
                    text = if (isRestoring) "Restoring..." else "Restore Purchases",
                    fontSize = 12.sp,
                    color = TextSecondary,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Text(text = "·", color = TextMuted, fontSize = 12.sp)

            TextButton(onClick = { openManageSubscriptions() }) {
                Text(
                    text = "Manage Subscription",
                    fontSize = 12.sp,
                    color = AmberGold,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        Text(
            text = "Google Play Subscriptions auto-renew unless cancelled at least 24 hours prior to renewal in your Google Play account (Settings > Payments & Subscriptions). Unused subscription credits do not rollover; purchased one-time Top-Up credits never expire.",
            fontSize = 10.sp,
            color = TextMuted,
            textAlign = TextAlign.Center,
            lineHeight = 14.sp
        )
    }
}
