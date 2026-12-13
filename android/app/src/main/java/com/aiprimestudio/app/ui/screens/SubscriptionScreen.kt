package com.aiprimestudio.app.ui.screens

import android.app.Activity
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
import com.aiprimestudio.app.billing.BillingManager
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
    val ctaLabel: String
)

private fun formatIsoBillingPeriod(isoPeriod: String?): String {
    return when (isoPeriod?.uppercase()) {
        "P1D" -> "24 hours"
        "P1W", "P7D" -> "7 days"
        "P1M" -> "month"
        "P1Y" -> "year"
        else -> isoPeriod?.takeIf { it.isNotBlank() } ?: "billing cycle"
    }
}

private fun formatIsoShortPeriod(isoPeriod: String?): String {
    return when (isoPeriod?.uppercase()) {
        "P1D" -> "24h"
        "P1W", "P7D" -> "week"
        "P1M" -> "month"
        "P1Y" -> "year"
        else -> formatIsoBillingPeriod(isoPeriod)
    }
}

private fun resolvePlaySubscriptionDisplay(
    productDetails: ProductDetails?,
    plan: PlayPlan
): ResolvedPlaySubDisplay {
    val offers = productDetails?.subscriptionOfferDetails
    if (offers.isNullOrEmpty()) {
        val fallbackCta = when (plan.id) {
            "sub_double_bonanza_weekly" -> "Subscribe · ₹1 Today (then ₹499/week)"
            "sub_weekly_creator" -> "Subscribe · ₹199/week"
            "sub_monthly_creator" -> "Subscribe · ₹998/month"
            else -> "Subscribe on Google Play"
        }
        return ResolvedPlaySubDisplay(
            primaryPrice = plan.price,
            periodSummary = plan.period,
            disclosureText = plan.disclosureText,
            ctaLabel = fallbackCta
        )
    }

    if (plan.id == "sub_double_bonanza_weekly") {
        val matchingIntroOffer = offers.find { offer ->
            offer.pricingPhases.pricingPhaseList.any { phase ->
                phase.priceAmountMicros == 1_000_000L &&
                    (phase.billingCycleCount == 1 || phase.billingPeriod == "P1D")
            }
        } ?: offers.first()

        val phases = matchingIntroOffer.pricingPhases.pricingPhaseList
        val introPhase = phases.firstOrNull()
        val recurringPhase = phases.lastOrNull()
        val introPrice = introPhase?.formattedPrice?.takeIf { it.isNotBlank() } ?: plan.price
        val recurringPrice = recurringPhase?.formattedPrice?.takeIf { it.isNotBlank() } ?: "₹499"
        val recurringLong = formatIsoBillingPeriod(recurringPhase?.billingPeriod ?: "P1W")
        val recurringShort = formatIsoShortPeriod(recurringPhase?.billingPeriod ?: "P1W")
        val hasMultiPhaseIntro = phases.size > 1 && introPhase != null && introPhase.priceAmountMicros == 1_000_000L

        return if (hasMultiPhaseIntro) {
            val introShort = formatIsoShortPeriod(introPhase?.billingPeriod ?: "P1D")
            val introLong = formatIsoBillingPeriod(introPhase?.billingPeriod ?: "P1D")
            ResolvedPlaySubDisplay(
                primaryPrice = introPrice,
                periodSummary = "$introShort Intro, then $recurringPrice/$recurringShort",
                disclosureText = "$introPrice for the first $introLong, then $recurringPrice every $recurringLong until cancelled. Auto-renews. Intro credits expire after 24 hours; each verified renewal grants 400 credits valid for 7 days.",
                ctaLabel = "Subscribe · $introPrice Today (then $recurringPrice/$recurringShort)"
            )
        } else {
            ResolvedPlaySubDisplay(
                primaryPrice = recurringPrice,
                periodSummary = "$recurringPrice/$recurringShort Recurring",
                disclosureText = "$recurringPrice every $recurringLong until cancelled. Auto-renews. Each verified renewal grants 400 credits valid for 7 days.",
                ctaLabel = "Subscribe · $recurringPrice/$recurringShort"
            )
        }
    }

    val baseOffer = offers.first()
    val recurringPhase = baseOffer.pricingPhases.pricingPhaseList.lastOrNull()
    val localizedPrice = recurringPhase?.formattedPrice?.takeIf { it.isNotBlank() } ?: plan.price
    val longPeriod = formatIsoBillingPeriod(
        recurringPhase?.billingPeriod ?: if (plan.id == "sub_monthly_creator") "P1M" else "P1W"
    )
    val shortPeriod = formatIsoShortPeriod(
        recurringPhase?.billingPeriod ?: if (plan.id == "sub_monthly_creator") "P1M" else "P1W"
    )
    val creditClause = when (plan.id) {
        "sub_weekly_creator" -> "230 credits per paid cycle, valid for 7 days"
        "sub_monthly_creator" -> "1,200 credits per paid cycle, valid for 30 days"
        else -> plan.creditSubtitle
    }
    val periodHeadline = when (plan.id) {
        "sub_weekly_creator" -> "7 Days Recurring · $localizedPrice"
        "sub_monthly_creator" -> "30 Days Recurring · $localizedPrice"
        else -> "$longPeriod Recurring"
    }
    val disclosure = if (shortPeriod == "month") {
        "$localizedPrice per month. $creditClause. Auto-renews until cancelled."
    } else {
        "$localizedPrice every $longPeriod. $creditClause. Auto-renews until cancelled."
    }
    return ResolvedPlaySubDisplay(
        primaryPrice = localizedPrice,
        periodSummary = periodHeadline,
        disclosureText = disclosure,
        ctaLabel = "Subscribe · $localizedPrice/$shortPeriod"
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
            period = "24h Intro, then ₹499/week",
            credits = 40,
            creditSubtitle = "40 credits for 24h, then 400 credits / 7 days",
            badge = "TRAIL OFFER",
            isPopular = true,
            disclosureText = "₹1 for the first 24 hours, then ₹499 every 7 days until cancelled. Auto-renews. Intro credits expire after 24 hours; each verified renewal grants 400 credits valid for 7 days."
        ),
        PlayPlan(
            id = "sub_weekly_creator",
            title = "Creator Weekly",
            price = "₹199",
            priceValue = 199,
            period = "7 Days Recurring",
            credits = 230,
            creditSubtitle = "230 credits per paid cycle, valid for 7 days",
            badge = "WEEKLY",
            disclosureText = "₹199 every 7 days. 230 credits per paid cycle, valid for 7 days. Auto-renews until cancelled."
        ),
        PlayPlan(
            id = "sub_monthly_creator",
            title = "Creator Monthly",
            price = "₹998",
            priceValue = 998,
            period = "30 Days Recurring",
            credits = 1200,
            creditSubtitle = "1,200 credits per paid cycle, valid for 30 days",
            badge = "BEST VALUE",
            disclosureText = "₹998 per month. 1,200 credits per paid cycle, valid for 30 days. Auto-renews until cancelled."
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

    val currentSelectedPlan = plans.find { it.id == selectedPlanId } ?: plans[0]
    val matchingProduct = productDetailsList.find {
        it.productId == selectedPlanId && it.productType == BillingClient.ProductType.SUBS
    }
    val selectedDisplay = resolvePlaySubscriptionDisplay(matchingProduct, currentSelectedPlan)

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

        // Plan Selection Cards (using Google Play localized pricing when available)
        plans.forEach { plan ->
            val isSelected = plan.id == selectedPlanId
            val borderColor = if (isSelected) AmberPrimary else CardBorder
            val planProduct = productDetailsList.find {
                it.productId == plan.id && it.productType == BillingClient.ProductType.SUBS
            }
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
                    }

                    Text(
                        text = planDisplay.primaryPrice,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Black,
                        color = if (isSelected) AmberGold else TextPrimary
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
        } else true

        // Google Play Subscription Purchase CTA (guarded by Google Sign-In)
        val subButtonReady = !isSignedIn || (matchingProduct != null && isIntroEligible)
        Button(
            onClick = {
                if (!isSignedIn) {
                    guestWarning = "Sign in with Google first"
                    billingManager.setStatusMessage("Sign in with Google first")
                    onNavigateToProfile()
                } else if (matchingProduct != null) {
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
                    text = if (!isSignedIn) {
                        "Sign in with Google first"
                    } else if (matchingProduct == null) {
                        "Connecting to Google Play..."
                    } else if (selectedPlanId == "sub_double_bonanza_weekly" && !isIntroEligible) {
                        "Intro Offer Already Claimed"
                    } else {
                        selectedDisplay.ctaLabel
                    },
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Black,
                    color = if (subButtonReady) Color.Black else TextMuted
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
            val localizedPrice = matchingTopUp?.oneTimePurchaseOfferDetails?.formattedPrice
            val canPurchaseTopUp = matchingTopUp != null && (!isSignedIn || activity != null)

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
                    }

                    Spacer(modifier = Modifier.width(10.dp))

                    Button(
                        onClick = {
                            if (!isSignedIn) {
                                guestWarning = "Sign in with Google first"
                                billingManager.setStatusMessage("Sign in with Google first")
                                onNavigateToProfile()
                            } else if (matchingTopUp != null) {
                                handlePurchaseLaunch(matchingTopUp)
                            }
                        },
                        enabled = matchingTopUp != null && canPurchaseTopUp,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = AmberGold,
                            disabledContainerColor = ObsidianBackground
                        ),
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = when {
                                matchingTopUp == null -> "${pack.fallbackPrice} · Syncing"
                                !isSignedIn -> "Sign In · ${localizedPrice ?: pack.fallbackPrice}"
                                else -> "Buy ${localizedPrice ?: pack.fallbackPrice}"
                            },
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Black,
                            color = if (matchingTopUp != null) Color.Black else TextMuted
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        TextButton(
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
                text = "Restore Purchases",
                fontSize = 12.sp,
                color = TextSecondary,
                fontWeight = FontWeight.SemiBold
            )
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
