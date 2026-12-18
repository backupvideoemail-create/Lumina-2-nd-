# AI Prime Studio — Google Play Console Release Preparation (`c2505c7` / Build #204)

> **Build Reuse Policy:** Reuse the existing GitHub Actions **Build #204** artifacts (`app-release-aab`, `app-debug-apk`, `release-verification-manifest`). Do **NOT** rebuild Android Gradle or upload/publish to Play Console without explicit Owner action.

---

## 1. Bundle & Version Code Check (`android/app/build.gradle.kts`)
- **Package ID:** `com.aiprimestudio.app` (Debug: `com.aiprimestudio.app.debug`)
- **Current Source Values:** `versionCode = 1`, `versionName = "1.0.0"`, `minSdk = 26`, `targetSdk = 36`, `compileSdk = 36`
- **Upload Signing:** Signed strictly via `KEYSTORE_BASE64` (`release.keystore`), never debug keystore.
- **Version Code Rule (Check in Play Console → App bundle explorer first):**
  - If **no AAB** has been uploaded yet to any Play Console track (Internal / Closed / Production) → **Reuse Build #204 AAB (`versionCode = 1`) as-is**. No Gradle rebuild needed.
  - If `versionCode = 1` **already exists** in Play Console (even in Draft / Internal Testing) → Play Console rejects duplicate `versionCode`. Bump `versionCode = 2` (and optionally `versionName = "1.0.1"`) in `android/app/build.gradle.kts`, push once to `main`, and upload that fresh CI AAB.

---

## 2. Store Listing Copy & Ready-to-Use Release Notes

- **App Name (<= 30 chars):** `AI Prime Studio`
- **Short Description (<= 80 chars):** `Create AI Avatar videos, custom voice reels, face swaps & studio photos.`
- **Full Description Draft:**
  > Create studio-grade AI photos, talking AI Avatars, singing lip-sync videos, and cinematic Reels in minutes with AI Prime Studio.
  >
  > Features:
  > - **AI Avatar Studio:** Create private Avatar profiles using your gallery photo or front camera selfie. Add your own song or record directly with your mic (Lip-Sync Mode), or type any script in English or Hindi using 20 expressive AI preset voices or your own recorded voice sample.
  > - **AI Photo & Video Templates:** Pick trending portrait or Reel templates and preview transparent credit pricing before every generation.
  > - **Fair Wallet & Automatic Refunds:** Check credit costs up front—if a generation fails, reserved credits are automatically restored to your wallet.
  > - **Privacy & Control:** All uploaded portraits, voice clips, and generated outputs are stored privately and can be deleted anytime inside the app or via our account deletion page.

- **Internal / Production Release Notes (`en-IN` / `en-US`, <= 500 chars):**
  ```text
  What's new in 1.0.0:
  • AI Avatar Studio: Lip-sync videos with your own song or live mic recording, plus Speak My Script in English & Hindi with 20 AI voices or your own voice sample.
  • Front-camera selfie & voice sample capture inside Avatar Profiles (permissions requested only when you tap capture/record).
  • Transparent live credit quotes, instant automatic refunds on failed jobs, and Google Play Billing support.
  ```

- **Available Graphics Assets Verified in Repo (`public/icons/`):**
  - App Icon (512×512 PNG): `public/icons/playstore-512.png` (also `icon-512.png`, `icon-maskable-512.png`, `icon-192.png`)
  - Owner still needs in Play Console: Feature Graphic (`1024×500` PNG/JPG) and real-device Phone Screenshots (`min 2`, 9:16 portrait from the Build #204 app).

---

## 3. Data Safety Form Mapping (`AndroidManifest.xml` + `server.ts`)

Declarations already confirmed in code (`CAMERA` & `RECORD_AUDIO` requested strictly on tap in `AvatarScreen.kt`):
- **Encrypted in transit?** **Yes** (`usesCleartextTraffic="false"`, HTTPS TLS everywhere).
- **Account & data deletion available?** **Yes** — In-app (`ProfileScreen.kt` → `DELETE /api/auth/account`) + Web link (`https://ai-prime-studio-photo-video.ai.studio/delete-account` returning HTTP 200).
- **Permissions declared in Manifest:** `INTERNET`, `ACCESS_NETWORK_STATE`, `com.android.vending.BILLING`, `POST_NOTIFICATIONS`, `CAMERA`, `RECORD_AUDIO` (`android.hardware.camera` `required="false"`).

| Data Type | Collected | Shared with Third Parties | Purpose | Ephemeral / User-Deletable |
| :--- | :--- | :--- | :--- | :--- |
| **Personal info (Name, Email, Firebase UID)** | Yes (Google Sign-In) | No (not sold / not shared for ads) | Account management, App functionality | Yes — deletable via in-app & `/delete-account` |
| **Photos & Videos (User portraits, template inputs, outputs)** | Yes | Sent encrypted to server-side AI processors (Google Gemini / WaveSpeedAI / Higgsfield) strictly to generate requested output | App functionality | Yes — stored in private R2 (`lumina-prime-ai-media`), deletable |
| **Audio / Voice & Music recordings (Mode A track & Mode B Voice Sample)** | Yes (only when user uploads/records) | Sent encrypted to server-side AI processors (WaveSpeedAI InfiniteTalk / OmniVoice) strictly on generation | App functionality | Yes — user-controlled consent + removable from profile / account deletion |
| **Purchase history / Transaction IDs** | Yes | Google Play Billing / Razorpay (Web) | Fraud prevention, compliance, entitlement | Payment ledger IDs retained strictly for statutory tax/fraud compliance without profile PII |
| **App Diagnostics / Error logs** | Yes | No | Security, analytics/reliability | Automated operational retention |

---

## 4. App Content, Content Rating, Ads & Target Audience
- **Ads Declaration:** **No, my app does not contain ads** (zero ad SDKs in `android/app/build.gradle.kts` or `package.json`).
- **Target Audience:** **18 and over recommended** (AI likeness avatars, face-swap, and in-app purchases/subscriptions; not designed for children).
- **Content Rating (IARC):** User-generated / AI-generated media = **Yes**; in-app report button present (`StudioScreen.kt` / `ReportModal` → `POST /api/reports`); no violence, gambling, or adult content.
- **Privacy Policy URL (verified HTTP 200):** `https://ai-prime-studio-photo-video.ai.studio/privacy`
- **Account Deletion URL (verified HTTP 200):** `https://ai-prime-studio-photo-video.ai.studio/delete-account`

---

## 5. App Access (Google Play Reviewer Instructions — Owner Fills Credentials)
Because the app requires **Google Sign-In**, provide working test instructions under **Play Console → App content → App access**:
- **Selection:** *"All or some functionality is restricted"* → Add instructions:
  - Dedicated Gmail test account email + password (use a clean QA Google account, **never** your personal primary admin mailbox password; grant test wallet credits via Admin dashboard so reviewers can test free generations safely).
  - Step-by-step reviewer instructions:
    1. Launch app and tap **Continue with Google** using the provided test account.
    2. Browse Home Photo & Video templates, or open **AI Avatar** tab to create an Avatar Profile (using Gallery or Front Camera) and test **Mode A (Lip-Sync)** or **Mode B (Speak My Script)**.
    3. Open **Plans / Wallet** to view Google Play Billing subscription & top-up packs (test-card / Play Console license tester flow).
    4. Account deletion is accessible via **Profile → Delete Account** and `https://ai-prime-studio-photo-video.ai.studio/delete-account`.

---

## 6. All 7 Existing Google Play Billing SKUs Checklist (`BillingManager.kt`)
Verify every SKU ID in **Play Console → Monetize → Products** matches **character-for-character** and is **Active** (for India / target countries):

| Product Type | Exact SKU ID | Expected Behavior in App |
| :--- | :--- | :--- |
| Subscription | `sub_double_bonanza_weekly` | Base weekly plan (₹499 / 400 credits) + Introductory Offer phase (`₹1` / `1_000_000` micros, 1 day `P1D` / `billingCycleCount = 1`, 40 trial credits) |
| Subscription | `sub_weekly_creator` | Weekly recurring (₹199 / 230 credits / 7 days) |
| Subscription | `sub_monthly_creator` | Monthly recurring (₹998 / 1200 credits / 30 days) |
| One-time (In-App) | `topup_49` | Starter Top-Up (₹49 / 45 credits) |
| One-time (In-App) | `topup_99` | Creator Top-Up (₹99 / 95 credits) |
| One-time (In-App) | `topup_199` | Power Top-Up (₹199 / 200 credits) |
| One-time (In-App) | `topup_399` | Studio Top-Up (₹399 / 420 credits) |

---

## 7. Remaining Launch Sequence (Internal → Closed → Production)
1. **Cloud Run First:** Approve and run Cloud Run deploy (`docs/operations/CLOUD_RUN_DEPLOY_APPROVAL_c2505c7.md`) so `https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app/api/features/ai-avatar` returns HTTP `200` before testing Android APK/AAB!
2. **Play Console Setup:** Upload Build #204 `app-release.aab` to **Internal Testing** (bump `versionCode` to `2` ONLY if `versionCode = 1` is already uploaded), complete Data Safety, App Access, Content Rating, Store Listing, and activate the 7 SKUs.
3. **Real-Device Internal QA (`14/14` Manual Matrix):** Test on physical Android phone via Play Internal Testing link — Google Sign-In, Home templates, Camera Selfie permission-on-tap + capture/retake, Mic Recording (`Mode A` & `Profile Voice`), Mode A & Mode B quotes/generations (under ₹500 cap), R2 video playback, Play Billing license-tester purchase + Restore Purchases, Report modal, Account Deletion on a throwaway account.
4. **Closed Testing → Production:** Personal developer accounts created after Nov 13, 2023 require Closed Testing (12+ testers opted in for 14 continuous days); Organization accounts can apply for Production directly after passing Internal QA & Console policy review.

---

## 8. ₹500 Controlled Live API Test Readiness (Zero Calls Run Yet)
All code paths for quote → +40% markup once → live FX → full reservation → R2 private save → auto-refund on failure are **verified in isolated suites**. Estimate before running real ₹500 test:
- **Gemini Photo (`gemini-2.5-flash-image`):** ~$0.039/image list (~₹4.6/call with FX ~84 + 40% markup → ~5 credits).
- **Gemini TTS (`gemini-3.8-flash-lite-tts`):** Min ~$0.005 + $0.0012/s + $0.00004/char (~₹1–₹3 per short script).
- **WaveSpeed Avatar Mode A / Mode B Stage 2 (`wavespeed-ai/infinitetalk-fast` 480p) & Stage 1 (`wavespeed-ai/omnivoice/voice-clone`):** Live dynamic price via `/api/v3/model/price` before submission (typical 5–10s test clip ~₹10–₹40 credits depending on live WaveSpeed tier).
- **Recommended ₹500 Controlled Smoke Budget:**
  1. 1 × Mode A Lip-Sync (5–8s recorded mic/clip, ~₹20–40)
  2. 1 × Mode B Preset AI Voice (`en-IN` or `hi-IN`, ~₹20–45)
  3. 1 × Mode B My Voice (OmniVoice clone + InfiniteTalk, ~₹30–60)
  4. 1 × Gemini Photo generation (~₹5–10)
  5. 1 × Short FaceSwap video (5s 480p, quote checked upfront)
  - Total estimated spend well under ₹200–₹300 leaving generous buffer inside ₹500! (Admin 0-credit wallet isolation only skips customer wallet deduction; **actual WaveSpeed/Gemini/Higgsfield provider balance is still billed** — start with 5–8 second clips.)
