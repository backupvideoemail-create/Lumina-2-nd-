# Items for Owner review (legal wording and claims)

Source gap: `AI_Prime_Studio_Subscription_Source_of_Truth_v1.0` was not available in this session (it is not among the Project documents). The public legal pages therefore carry NO credit-expiry or validity terms. Please add that file or its text, and the terms can be added in a minimal edit.

What changed on the public pages (public/legal/*.html) versus the in-app text in `LegalModal.tsx`:
1. Removed "1-click" cancellation and "immediately" wording. Evidence: `/api/subscription/cancel` cancels on Razorpay only when the stored mandate id starts with `sub_`, otherwise it only marks the record as cancelled locally. If the gateway call fails the subscription stays active. So "immediate" cannot be promised.
2. Removed "within 24 hours" billing resolution promise (no evidence of an SLA).
3. Removed "never used to train foundation models" and "256-bit" wording (not verifiable from code).
4. Account deletion: removed "permanently deletes ... media files". I did not find a verified deletion path for stored media in this review. Google Play needs an accurate deletion description, so please have the Primary Builder confirm what the in-app delete removes.
5. Kept unchanged: Rs 1 trial, Rs 499 weekly, 400 credits, plan name. No pricing cards, plan IDs or checkout UI were touched. Rs 199 and Rs 998 appear nowhere on the public pages.
6. Payment provider: Razorpay (adapter in `server.ts`). The public pages do not name a provider.

Please also have the Primary Builder align `LegalModal.tsx` with items 1-4. I did not edit that file.

Unverified claims left out of public pages: any provider name, any output resolution beyond the 480p / 720p options in the UI, any generation time, any price, any quality claim, any realism claim.

## Update 20 Dec 2026 — credit terms added
Approved source (summarised in the shared Notion SEO status page, section 14) is now reflected in the public Terms and Refund pages: Double Bonanza (₹1 / 24h / 40 intro credits valid 24h, first ₹499 after intro, then ₹499 every 7 days with 400 credits valid 7 days), Creator Weekly (₹199, 230 credits, 7 days), Creator Monthly (₹998, 1,200 credits, 30 days), no rollover, top-ups no expiry. No payment provider is named (Razorpay → Cashfree migration unverified). Pricing cards, plan IDs, checkout and billing code are untouched. The in-app LegalModal text is not changed by this PR: Primary Builder should align it. Top-up pack prices were not added to the public pages (kept short).
