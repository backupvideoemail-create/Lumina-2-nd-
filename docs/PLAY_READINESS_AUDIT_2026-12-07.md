# AI Prime Studio — Play Store Readiness Audit (Cloud AI, 2026-12-07)

Base: `main` @ `5d0986ba99d2ffda603d5296ff44dc98ea1f6648`.
Branch: `cloud-ai/play-readiness-duration-consent-audit-on-5d0986ba99d2ffda603d5296ff44dc98ea1f6648`.
Status words: PASS / FAIL / IMPLEMENTED_SOURCE_ONLY / NOT TESTED / BLOCKED / NOT VERIFIED.

## 1. What changed in this branch
| Area | Result |
|---|---|
| Duration UI (FaceSwapModal) | Before upload: capability card "4s – 15s+" (min 4s, default 7s, auto multi-part explained), no fake "0s→7s". After upload/scene: big "Selected Duration", clock range, −/+ and slider (4s..real length), Start/End stay in Advanced, preview confined to selected part. Real duration is floored (never rounds above the file). PASS (UI screenshots 360/390px, string tests). |
| Trim Video / Top Up | Credit shortfall shows both buttons; Top Up reuses existing top-up/plans flow. Quote/pricing code untouched. |
| Consent | Create Own: small checkbox directly above Generate; real value sent (no hardcoded true). Template/scene: no checkbox; one-time server-recorded permission (`/api/auth/likeness-permission`). Server still rejects without either; audit `likenessConsent.source` = `per_request` or `stored_permission`. Create Own can never use stored permission. |
| Admin reports | Added read-only `GET /api/admin/reports` + small list in Admin → Feedback tab. |

## 2. Test evidence (actually executed)
* `npx tsc --noEmit` — PASS. `npx vite build` — PASS.
* `npm test` — 769 PASS / 0 FAIL (new Suite 59). Test 53.1 and 58.5 assertions were updated only for moved UI text (consent checkbox location, button wording); no payment/security assertion was weakened.
* Multi-part splits via real `computeMultiPartSegments`: 17s=13+4, 20s=15+5, 30s=15+15, 32s=15+13+4 — PASS.
* Real FFmpeg (existing `videoTrimmer`): synthetic 32s/24fps source, range 5s–12s → 168 frames (expected 168); output frame 0 matches source frame 120 (PSNR 40 dB vs ~15 dB for neighbouring frames) — PASS frame-accurate. Split 15+13+4 → 360+312+96 = 768 frames — PASS.
* Not tested: live generation, live payment, real Firestore write of the permission record (sandbox has no credentials) — NOT TESTED. Server permission endpoint/gates are IMPLEMENTED_SOURCE_ONLY + string-asserted.

## 3. Account deletion audit
* In-app: Profile → Delete (LegalModal `delete`), Android `ProfileScreen.kt` opens `/delete-account` and also calls `DELETE /api/auth/account`. PASS (source).
* External `/delete-account`: SPA route in `App.tsx` (no login needed to read the page; sign-in needed to confirm). Live accessibility/geo-blocking: **NOT VERIFIED** (automated fetch blocked by robots/proxy). Owner: open it in a logged-out incognito window on mobile data.
* Disclosure of AutoPay/Play subscription not auto-cancelled: present in LegalModal (lines ~113, ~125). PASS.
* Server flow: deletes media (`deleteUserMedia`) → `deleteAccount` removes user, auth identity, wallet, likes, in-memory generations/transactions; subscription kept in restricted record by design.
* **GAP (needs Owner approval, not changed):** Firestore `generations`, `reports`, `payments` documents of the user are not explicitly deleted by `deleteAccount` (only users/auth_identities/wallets/user_likes are). Generation docs may keep prompts/media references. Recommended fix: delete user's `generations` (+ their R2 keys, already wiped) and anonymise `reports.userId`; keep only payment/ledger rows required for tax/fraud with PII stripped. Protected area → Primary + Owner approval.
* Retention wording: payment IDs retained "for tax/fraud/statutory compliance without profile PII" — state the concrete period in the Privacy Policy (Owner/legal decision; commonly several years under Indian tax rules — verify with CA).

## 4. AI-generated content report audit
* Web: `GenerationViewerModal` → `ReportModal` → `POST /api/reports`. Auth required, rate-limited 30/min, generation ownership checked (admin exception), persisted to `reports` (Firestore), emits `USER_CRITICAL_REPORT` monitoring event. Error text from server shown to customer. PASS (source).
* Android: `AppRepository`/`ApiService` contain report calls; `StudioScreen.kt` has the entry. Not run on a device — NOT TESTED.
* Gap found and fixed: no admin way to read reports → `GET /api/admin/reports` (requireAdmin) + list in Admin dashboard. Gap remaining: no "resolved/actioned" status on reports (Primary follow-up).
* Gap: `generationId` may be "unspecified" (allowed) — acceptable, but Play reviewers like in-content reporting; keep button visible on every result.

## 5. Payment architecture & Google Play compliance (plan only, NO code changed)
**Recommendation:** keep Website = Razorpay unchanged. Android (Play) app = Google Play Billing (already present: `BillingManager.kt`, `/api/billing/googleplay/verify`). Do not ship Razorpay checkout inside the Play-distributed app.
1. **Why:** Google Play Payments policy requires Play Billing for digital goods/credits/subscriptions sold in apps distributed via Play. India alternative / user-choice billing exists only for enrolled developers and needs enrollment + API integration + reporting; verify eligibility in Play Console before relying on it. Not recommended for launch (more work, fee still applies).
2. **One backend, one identity:** Firebase user id stays the key. Every payment writes one ledger row with `source` (`razorpay` | `google_play`), `externalTransactionId` (Razorpay payment_id | Play orderId), `purchaseToken` (Play only), `verifiedAt`, `idempotencyKey`.
3. **Idempotency:** Razorpay — existing exactly-once on payment_id. Play — existing hash of `purchaseToken` + `getPaymentAuthoritative(purchaseToken)`; keep: verify with Play Developer API → grant credits once → acknowledge/consume → store token hash. RTDN voided/refund handlers already exist (`~7638`).
4. **Policy risk — unified wallet:** Play treats in-app virtual currency as usable only in the app it was bought for. A Razorpay-bought balance spent inside the Play app, or Play-bought credits spent on the website, is a gray area. Safe options:
   * **A (recommended for launch):** One wallet, but per-grant `source` channel. Play-bought credits are spendable everywhere the app title is used (the same product "AI Prime Studio" on web + app is arguably the same title — **get written confirmation from Play support before launch**). Razorpay credits are spendable on web only until policy is confirmed; Android UI hides them or shows "web credits".
   * **B (strictest):** two buckets inside the same ledger (`webCredits`, `playCredits`); each only spendable in its channel. Technical impact: `grants[]` already has `source`; add channel filter in deduction. CX: user may see two balances.
   * **C:** accept policy risk with one pooled balance — not recommended.
5. Owner Action: ask Play support/Console policy contact (and keep the reply) which of A/B is allowed.

## 6. Source facts for Play Console (verified from repo)
* Package: `com.aiprimestudio.app` (debug `.debug`). `versionCode = 1`, `versionName = "1.0.0"` (`android/app/build.gradle.kts`) — **must be raised for every new upload**. minSdk 26, targetSdk 36, compileSdk 36.
* Permissions: INTERNET, ACCESS_NETWORK_STATE, `com.android.vending.BILLING`, POST_NOTIFICATIONS.
* Play Billing product IDs in source: `sub_intro_daily`, `sub_weekly_creator`, `sub_monthly_creator`, `sub_double_bonanza_weekly`, and `topup_*` prefix (exact top-up IDs: confirm in Play Console in-app products — NOT VERIFIED here).
* Ads: no ad SDK found in `build.gradle.kts`/`package.json` → "No ads" (re-check before submit). Analytics/Crashlytics SDK: not found in Android gradle — NOT VERIFIED for web.
* Legal URLs (served by SPA): `/privacy`, `/terms`, `/refund`, `/delete-account` on `https://ai-prime-studio.ai.studio`. Live status NOT VERIFIED.
* Signing: release via `KEYSTORE_FILE` env + CI (Primary Run #128, AAB SHA-256 `49a13e6e90fa4967173b633ca9c4b9c9c53402945caced97279e5844b6fb35ee`).

### Data Safety draft (evidence-based; Owner confirms in Console)
| Data | Collected | Shared | Purpose | Deletable |
|---|---|---|---|---|
| Name, email (Google sign-in) | Yes | No | Account | Yes (delete account) |
| Photos/videos uploaded | Yes | Sent to AI provider processors for generation | App functionality | Yes |
| Generated media | Yes | No | App functionality | Yes |
| Purchase history/payment IDs | Yes | Razorpay / Google Play | Payments, fraud/tax | Partly retained (statutory) |
| Face photos (biometric-like) | Processed for generation | Provider processors | Functionality | Yes — consider disclosing as "photos"; legal review for biometric wording |
| Device/app logs | Server logs | No | Security | — |
Data encrypted in transit: yes (HTTPS). Deletion mechanism: in-app + web URL.

### Content Rating / Target Audience / App Access (drafts)
* Target audience: 18+ recommended (AI face-swap, payments). Not designed for children.
* Content rating: user-generated/AI-generated content — answer "yes" to UGC/AI features; no violence/sex content by design.
* App access: login required (Google Sign-In) → provide Play reviewers a **test account** with credits; Owner Action.
* Ads: none.

## 7. Owner Play Console checklist — split
**Done by Cloud AI (source/policy):** package/version facts, billing product-ID inventory, URL inventory, Data Safety draft, rating/audience/ads/app-access drafts, payment-policy analysis, testing checklist below.
**Owner Action only:** verify account type (Personal vs Organization) and creation date in Play Console → Settings → Developer account; create app; enter Data Safety/Content Rating/Target audience forms; create in-app products/subscriptions matching IDs; upload AAB to Internal Testing; add testers; run on a real Android device; confirm URLs open logged-out; test-account credentials for reviewers.
**Closed-testing rule (verify in Console for your account):** *personal* developer accounts created after 13 Nov 2023 normally must run a closed test with **12+ testers opted in for 14 continuous days** before production access; *organization* accounts are normally exempt. Your Console "Dashboard" shows which applies.

### Internal Testing checklist
1. New AAB with higher `versionCode`, signed with upload key. 2. Install via internal link on a real device. 3. Google Sign-In. 4. Browse templates/videos. 5. Create Own FaceSwap with checkbox. 6. Template FaceSwap → first-time permission dialog once. 7. Report a generation. 8. Delete-account flow on a throwaway account. 9. Play Billing test purchase with a licensed tester (no real money). 10. Restore purchases.

## 8. Release Evidence Report template (one per release)
| Field | Value |
|---|---|
| Main SHA | |
| AAB SHA-256 (raw) | |
| Upload cert SHA-1 / SHA-256 | |
| versionCode / versionName | |
| GitHub CI run # | |
| Focused tests (counts) | |
| Release Verification Manifest (link) | |
| Cloud AI PR / commit | |


---

## 9. UPDATE 2026-12-25 — FACE-SAFE v1.0 alignment (Cloud AI, base `main` @ `27d2ca265892742ab99f1b31a850d173de36c2d3`)

Status words as above. Nothing here claims Google has approved the app or that publication is guaranteed. Evidence below is the Primary Builder's reported results (verify script 73/0, npm tests 773/0, Firestore Rules tests 25/0, Owner manual test) plus Cloud AI source reading; Cloud AI did not re-run the Primary's test suites unless stated in the PR report.

### 9.1 Google Play policy references (re-read 2026-12-25; fetch tool returned stored copies dated 18-25 Dec 2026)
| Policy | Requirement (paraphrased) | Where AI Prime Studio stands |
|---|---|---|
| AI-Generated Content (answer 13985936) | Apps generating images/video from user prompts must block restricted content (e.g. child exploitation, deceptive behaviour) and let users report/flag offensive AI content without leaving the app; use reports to improve moderation. | In-app Report button on result viewer -> `POST /api/reports` (auth, real generation ID, ownership) -> admin review OPEN > IN_REVIEW > ACTIONED/DISMISSED. Content-Guard blocks clearly prohibited text before provider dispatch. IMPLEMENTED (source + Primary tests). Device test on Android: NOT TESTED by Cloud AI. |
| AI Content Safeguards (answer 16353813) | Safeguards such as filters/classifiers on inputs and outputs; industry-standard testing. | Deterministic server-side text checks + provider moderation. NOT complete image/video deepfake detection; stated plainly in FAQ/Terms. Owner should keep store copy within this scope. |
| User Data (answer 10144311) | Public privacy policy (not PDF, not editable) covering collection, sharing, retention/deletion, contact; Data safety form must match; third-party/AI integrations remain developer responsibility; no selling of personal data. | Privacy Policy lists Firebase/Google Cloud, Cloudflare R2, Gemini, WaveSpeed, Cashfree, Google Play Billing, legacy Razorpay; retention and deletion described; LIVE-MATCH stated as not collecting biometrics. Data safety form: OWNER ACTION. |
| Account Deletion (answer 13327111) | In-app deletion path + web deletion URL; delete associated data; disclose retained data (fraud/legal) in the privacy policy. | In-app Profile delete + `/delete-account`; `public/legal/account-deletion.html`; retention of minimal pseudonymized payment/report/consent-audit records is disclosed. Data safety deletion URL: OWNER ACTION. |
| Payments (answer 10281818) | Digital items such as virtual currency, and app subscriptions/unlocked features, must use Google Play Billing in the Play app (alternative billing options exist in India under conditions on that page). | Android uses Google Play Billing; web checkout uses Cashfree when enabled. Product IDs, RTDN and closed-test purchase proof: OWNER ACTION. The page itself does not cover subscription disclosure rules; check the full Payments policy before submission. |
| App Review preparation (answer 9859455) | Privacy policy link in listing and app, ads declaration, sign-in instructions for reviewers, target audience, permissions, content rating. | OWNER ACTION in Play Console. Provide reviewer test login instructions without sharing secrets in the repo. |

### 9.2 Items from section 3/4 that are now closed or changed
* Section 4 gap "no resolved/actioned status on reports": CLOSED in source: statuses OPEN, IN_REVIEW, ACTIONED, DISMISSED with review history; admin-only routes; `firestore.rules` gives clients no write access to `/reports`.
* Section 4 gap "generationId may be unspecified": CLOSED in source by commit `27d2ca2` (Fix B): missing, empty or placeholder IDs are rejected (`GENERATION_ID_REQUIRED`), existence and ownership verified.
* Consent: server-recorded likeness permission is now atomic with its audit record (Fix A, transaction; failed audit write rolls the permission back).
* Section 3 retention wording: the Privacy Policy now says saved creations remain until deleted and no automatic expiry timer is enforced; payment/report/consent-audit records may be kept where needed for tax, fraud prevention or law; exact statutory periods are not invented. Cloud AI did not re-test the full deletion workflow end to end. The Firestore `generations`/`reports`/`payments` deletion question in section 3 should be confirmed by the Primary Builder against current `deleteAccount` behaviour (the Privacy text says generations, avatar profiles and likes are removed).
* `firestore.rules` hardening is committed but must be DEPLOYED by the Owner.

### 9.3 FACE-SAFE v1.0 control matrix for reviewers
| Control | Status | Reviewer-visible location |
|---|---|---|
| Consent-Lock | AVAILABLE NOW | Terms 1; FAQ `#safety-consent`; Create Own checkbox |
| Content-Guard (text) | AVAILABLE NOW (scope: text checks on supported routes) | Terms 2; FAQ `#safety-content` |
| Reporting and admin review | AVAILABLE NOW | Terms 4; in-app Report; FAQ |
| Privacy-Lock | AVAILABLE NOW | Privacy 3-6; Account Deletion page |
| Payment-Trace | AVAILABLE NOW | Refund policy 2; Privacy 5; FAQ `#safety-payments` |
| AI transparency label | AVAILABLE NOW (visible label only, no invisible watermark claim) | Terms 3; result viewer badge |
| LIVE-MATCH (selfie, liveness, 1:1 face match) | PENDING / Coming Soon / under evaluation; no biometric code, SDK or data collection exists | Privacy 7; FAQ `#safety-live-match` |

### 9.4 Remaining Owner-only Play Console actions
1. Deploy this release and `firestore.rules`; then confirm the public policy URLs load without login.
2. Complete/refresh the Data safety form (collected data, sharing with the processors listed in the Privacy Policy, deletion URL) so it matches the Privacy Policy.
3. Complete AI-generated content / user safety declarations and the IARC content rating; set target audience.
4. Review store listing text: no "guaranteed identity preservation", "undetectable deepfakes", "active Rs 1 payment" or "live biometric face match" claims.
5. Verify Play Billing product IDs, RTDN and closed-testing purchases; provide reviewer access instructions.
6. Rs 1 Double Bonanza stays visible only as "Activation pending"; it is not purchasable until Cashfree written confirmation, sandbox proof and an Owner go-live decision.
