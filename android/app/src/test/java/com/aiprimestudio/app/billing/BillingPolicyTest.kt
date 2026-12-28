package com.aiprimestudio.app.billing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure JVM JUnit 4 tests for Google Play Billing validation and purchase safety policies.
 * Requires testImplementation("junit:junit:4.13.2") in android/app/build.gradle.kts (owned by Cloud 2).
 */
class BillingPolicyTest {

    private fun validDoubleBonanzaOffer(token: String = "offer_intro_1inr_p1d") = SubscriptionOfferSnapshot(
        offerToken = token,
        phases = listOf(
            PricingPhaseSnapshot(
                currencyCode = "INR",
                priceAmountMicros = 1_000_000L,
                formattedPrice = "₹1",
                billingPeriod = "P1D",
                billingCycleCount = 1
            ),
            PricingPhaseSnapshot(
                currencyCode = "INR",
                priceAmountMicros = 499_000_000L,
                formattedPrice = "₹499",
                billingPeriod = "P1W",
                billingCycleCount = 0
            )
        )
    )

    private fun base499WeeklyOffer(token: String = "offer_base_499") = SubscriptionOfferSnapshot(
        offerToken = token,
        phases = listOf(
            PricingPhaseSnapshot(
                currencyCode = "INR",
                priceAmountMicros = 499_000_000L,
                formattedPrice = "₹499",
                billingPeriod = "P1W",
                billingCycleCount = 0
            )
        )
    )

    @Test
    fun doubleBonanza_acceptsExactApprovedIntroAndRecurringOffer() {
        val result = BillingValidationPolicy.validateDoubleBonanzaOffer(
            listOf(base499WeeklyOffer(), validDoubleBonanzaOffer())
        )
        assertTrue(result.isValid)
        assertEquals("offer_intro_1inr_p1d", result.offerToken)
        assertEquals("₹1", result.primaryPrice)
        assertTrue(result.periodSummary.contains("₹1 for 24 hours"))
        assertTrue(result.periodSummary.contains("₹499 every 7 days"))
        assertFalse(result.disclosureText.contains("TRAIL OFFER", ignoreCase = true))
        assertTrue(result.disclosureText.contains("not a free trial", ignoreCase = true))
    }

    @Test
    fun doubleBonanza_neverFallsBackToFirstOfferWhenIntroMissing() {
        val result = BillingValidationPolicy.validateDoubleBonanzaOffer(
            listOf(base499WeeklyOffer("offer_first_should_not_be_selected"))
        )
        assertFalse(result.isValid)
        assertNull(result.offerToken)
    }

    @Test
    fun doubleBonanza_rejectsWrongCurrencyPriceDurationCyclesOrRecurringPhase() {
        val cases = listOf(
            // Wrong intro currency
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("USD", 1_000_000L, "$1", "P1D", 1),
                    PricingPhaseSnapshot("INR", 499_000_000L, "₹499", "P1W", 0)
                )
            ),
            // Wrong intro price
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("INR", 2_000_000L, "₹2", "P1D", 1),
                    PricingPhaseSnapshot("INR", 499_000_000L, "₹499", "P1W", 0)
                )
            ),
            // Wrong intro duration (P7D instead of P1D)
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("INR", 1_000_000L, "₹1", "P7D", 1),
                    PricingPhaseSnapshot("INR", 499_000_000L, "₹499", "P1W", 0)
                )
            ),
            // Wrong intro cycle count (2 instead of 1)
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("INR", 1_000_000L, "₹1", "P1D", 2),
                    PricingPhaseSnapshot("INR", 499_000_000L, "₹499", "P1W", 0)
                )
            ),
            // Wrong recurring price (₹599 instead of ₹499)
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("INR", 1_000_000L, "₹1", "P1D", 1),
                    PricingPhaseSnapshot("INR", 599_000_000L, "₹599", "P1W", 0)
                )
            ),
            // Wrong recurring period (P1M instead of P1W)
            validDoubleBonanzaOffer().copy(
                phases = listOf(
                    PricingPhaseSnapshot("INR", 1_000_000L, "₹1", "P1D", 1),
                    PricingPhaseSnapshot("INR", 499_000_000L, "₹499", "P1M", 0)
                )
            ),
            // Blank offerToken
            validDoubleBonanzaOffer(token = "   ")
        )

        cases.forEach { badOffer ->
            val result = BillingValidationPolicy.validateDoubleBonanzaOffer(listOf(badOffer))
            assertFalse("Expected rejection for $badOffer", result.isValid)
            assertNull(result.offerToken)
        }
    }

    @Test
    fun creatorWeekly_validatesExactInr199P1W() {
        val good = SubscriptionOfferSnapshot(
            offerToken = "weekly_199",
            phases = listOf(PricingPhaseSnapshot("INR", 199_000_000L, "₹199", "P1W", 0))
        )
        val ok = BillingValidationPolicy.validateCreatorWeeklyOffer(listOf(good))
        assertTrue(ok.isValid)
        assertEquals("weekly_199", ok.offerToken)
        assertEquals("₹199 per 7 days", ok.periodSummary)

        val wrongPeriod = good.copy(
            phases = listOf(PricingPhaseSnapshot("INR", 199_000_000L, "₹199", "P1M", 0))
        )
        assertFalse(BillingValidationPolicy.validateCreatorWeeklyOffer(listOf(wrongPeriod)).isValid)
    }

    @Test
    fun creatorMonthly_validatesExactInr998P1MAndUsesMonthlyLabel() {
        val good = SubscriptionOfferSnapshot(
            offerToken = "monthly_998",
            phases = listOf(PricingPhaseSnapshot("INR", 998_000_000L, "₹998", "P1M", 0))
        )
        val ok = BillingValidationPolicy.validateCreatorMonthlyOffer(listOf(good))
        assertTrue(ok.isValid)
        assertEquals("monthly_998", ok.offerToken)
        assertEquals("₹998 per month", ok.periodSummary)
        assertTrue(ok.disclosureText.contains("per month"))
        assertTrue(ok.disclosureText.contains("credits valid for 30 days"))
        assertFalse(ok.periodSummary.contains("30 Days", ignoreCase = true))

        val wrongPrice = good.copy(
            phases = listOf(PricingPhaseSnapshot("INR", 999_000_000L, "₹999", "P1M", 0))
        )
        assertFalse(BillingValidationPolicy.validateCreatorMonthlyOffer(listOf(wrongPrice)).isValid)
    }

    @Test
    fun topUps_validateAllFourApprovedInrAmountsAndRejectMismatches() {
        val expected = mapOf(
            "topup_49" to Pair(49_000_000L, "₹49"),
            "topup_99" to Pair(99_000_000L, "₹99"),
            "topup_199" to Pair(199_000_000L, "₹199"),
            "topup_399" to Pair(399_000_000L, "₹399")
        )
        expected.forEach { (id, pair) ->
            val ok = BillingValidationPolicy.validateTopUpOffer(id, "INR", pair.first, pair.second)
            assertTrue("Expected valid top-up $id", ok.isValid)
            assertEquals(pair.second, ok.localizedPrice)

            assertFalse(BillingValidationPolicy.validateTopUpOffer(id, "USD", pair.first, "$1").isValid)
            assertFalse(BillingValidationPolicy.validateTopUpOffer(id, "INR", pair.first + 1_000_000L, pair.second).isValid)
        }
        assertFalse(BillingValidationPolicy.validateTopUpOffer("topup_unknown", "INR", 49_000_000L, "₹49").isValid)
    }

    @Test
    fun decideBillingLaunchResult_handlesAlreadyOwnedCanceledAndErrors() {
        val ok = BillingValidationPolicy.decideBillingLaunchResult(PlayBillingResponseCodes.OK, "")
        assertEquals(BillingLaunchDecision.LAUNCHED, ok.decision)
        assertFalse(ok.shouldRestore)
        assertNull(ok.message)

        val owned = BillingValidationPolicy.decideBillingLaunchResult(PlayBillingResponseCodes.ITEM_ALREADY_OWNED, "")
        assertEquals(BillingLaunchDecision.ITEM_ALREADY_OWNED, owned.decision)
        assertTrue(owned.shouldRestore)
        assertNotNull(owned.message)

        val canceled = BillingValidationPolicy.decideBillingLaunchResult(PlayBillingResponseCodes.USER_CANCELED, "")
        assertEquals(BillingLaunchDecision.USER_CANCELED, canceled.decision)
        assertFalse(canceled.shouldRestore)

        val failed = BillingValidationPolicy.decideBillingLaunchResult(PlayBillingResponseCodes.BILLING_UNAVAILABLE, "Unavailable")
        assertEquals(BillingLaunchDecision.FAILED, failed.decision)
        assertFalse(failed.shouldRestore)
        assertNotNull(failed.message)
    }

    @Test
    fun boundedBackoff_capsRetriesAndStopsOnPermanentErrors() {
        assertEquals(1_000L, BillingValidationPolicy.computeBoundedBackoffDelayMs(0))
        assertEquals(2_000L, BillingValidationPolicy.computeBoundedBackoffDelayMs(1))
        assertEquals(4_000L, BillingValidationPolicy.computeBoundedBackoffDelayMs(2))
        assertEquals(8_000L, BillingValidationPolicy.computeBoundedBackoffDelayMs(3))
        assertEquals(16_000L, BillingValidationPolicy.computeBoundedBackoffDelayMs(4))
        assertNull(BillingValidationPolicy.computeBoundedBackoffDelayMs(5))

        assertTrue(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.SERVICE_DISCONNECTED))
        assertTrue(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.SERVICE_UNAVAILABLE))
        assertTrue(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.NETWORK_ERROR))
        assertFalse(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.BILLING_UNAVAILABLE))
        assertFalse(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.DEVELOPER_ERROR))
        assertFalse(BillingValidationPolicy.isTransientBillingError(PlayBillingResponseCodes.FEATURE_NOT_SUPPORTED))
    }

    @Test
    fun restoreOutcome_reportsEmptyAndFailureOnlyWhenAppropriate() {
        val userEmpty = BillingValidationPolicy.evaluateRestoreOutcome(
            subsOk = true,
            inAppOk = true,
            subsResponseCode = PlayBillingResponseCodes.OK,
            inAppResponseCode = PlayBillingResponseCodes.OK,
            foundCount = 0,
            userTriggered = true
        )
        assertNotNull(userEmpty)
        assertTrue(userEmpty!!.contains("No active Google Play"))

        val silentEmpty = BillingValidationPolicy.evaluateRestoreOutcome(
            subsOk = true,
            inAppOk = true,
            subsResponseCode = PlayBillingResponseCodes.OK,
            inAppResponseCode = PlayBillingResponseCodes.OK,
            foundCount = 0,
            userTriggered = false
        )
        assertNull(silentEmpty)

        val partialFail = BillingValidationPolicy.evaluateRestoreOutcome(
            subsOk = false,
            inAppOk = true,
            subsResponseCode = PlayBillingResponseCodes.SERVICE_UNAVAILABLE,
            inAppResponseCode = PlayBillingResponseCodes.OK,
            foundCount = 0,
            userTriggered = true
        )
        assertNotNull(partialFail)
        assertTrue(partialFail!!.contains("subscriptions"))
    }

    @Test
    fun activeSubscriptionConflict_blocksSecondConcurrentSubscription() {
        assertNull(
            BillingValidationPolicy.resolveActiveSubscriptionConflict(
                ownedActiveProductIds = emptySet(),
                serverSubscriptionStatus = "inactive",
                serverSubscriptionPlanId = ""
            )
        )
        assertNotNull(
            BillingValidationPolicy.resolveActiveSubscriptionConflict(
                ownedActiveProductIds = setOf("sub_weekly_creator"),
                serverSubscriptionStatus = "inactive",
                serverSubscriptionPlanId = ""
            )
        )
        assertNotNull(
            BillingValidationPolicy.resolveActiveSubscriptionConflict(
                ownedActiveProductIds = emptySet(),
                serverSubscriptionStatus = "active",
                serverSubscriptionPlanId = "sub_monthly_creator"
            )
        )
    }

    @Test
    fun manageSubscriptionUrl_targetsExactPackageAndOptionalSku() {
        assertEquals(
            "https://play.google.com/store/account/subscriptions?package=com.aiprimestudio.app",
            BillingValidationPolicy.buildManageSubscriptionUrl(null)
        )
        assertEquals(
            "https://play.google.com/store/account/subscriptions?sku=sub_weekly_creator&package=com.aiprimestudio.app",
            BillingValidationPolicy.buildManageSubscriptionUrl("sub_weekly_creator")
        )
    }
}
