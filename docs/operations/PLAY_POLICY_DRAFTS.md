# Play Console policy form drafts (NOT SUBMITTED; Owner must check each answer)

Sources: `AndroidManifest.xml`, `android/app/build.gradle.kts`, `public/legal/privacy-policy.html`,
`docs/operations/PLAY_CONSOLE_RELEASE_KIT_c2505c7.md`. Not verified on a real device or against SDK disclosures.

## URLs (Live HTTP verified 2026-12-28)
- Privacy Policy: `https://ai-prime-studio.ai.studio/legal/privacy-policy.html` — **HTTP 200** (`Privacy Policy | AI Prime Studio`, NOT homepage)
- Account deletion: `https://ai-prime-studio.ai.studio/legal/account-deletion.html` — **HTTP 200** (`Account and Data Deletion | AI Prime Studio`)
- Refund Policy: `https://ai-prime-studio.ai.studio/legal/refund-policy.html` — **HTTP 200** (`Refund and Credit Policy | AI Prime Studio`)
- Terms of Service: `https://ai-prime-studio.ai.studio/legal/terms-of-service.html` — **HTTP 200** (`Terms of Service | AI Prime Studio`)
- App contact website: `https://ai-prime-studio.ai.studio` — **HTTP 200** (`AI Prime Studio - AI Face Swap Video, AI Avatars & AI Video Templates`)

## Data safety
Encrypted in transit: **Yes** (`android:usesCleartextTraffic="false"`). Users can request deletion: **Yes** (in-app `ProfileScreen.kt` -> `deleteAccount()` + web deletion page).

| Data | Collected | Optional / Required | Purpose | User-deletable / Notes |
|---|---|---|---|---|
| Name, email, user ID; phone (optional) | Yes | Required (Google Sign-In); phone optional | Account management | Yes — in-app & web deletion |
| Photos and videos (face photos, source clips, outputs) | Yes | Optional (user initiates upload/capture) | App functionality | Yes — private storage; user-removable |
| Voice or audio recordings | Yes | Optional (only when user uploads/records in Avatar Studio) | App functionality | Yes — user-controlled |
| Purchase history, payment references | Yes | Required for paid purchases | App functionality, fraud prevention, legal records | Statutory/fraud ledger retained as required by law |
| Reports and consent records (user content) | Yes | Optional (user submits report/consent) | Safety, compliance | Safety/compliance records |
| Diagnostics and error logs | CHECK | Review release logging | Reliability | Confirm release build excludes HTTP body/PII logs (`okhttp3:logging-interceptor:4.12.0` is an `implementation` dep) |
| Device or other IDs (Firebase Auth, App Check Play Integrity) | CHECK against Firebase's disclosure | Required for security | Security, fraud prevention | Verify against official Google/Firebase SDK Data Safety sheet |

"Shared": media goes to AI processors (Google Gemini, WaveSpeed AI, configured video providers) strictly to generate the requested output. Play does not count a transfer to a service provider acting for you as sharing; **Owner must confirm provider terms allow that answer.**

## Source-backed Android Manifest & Permissions (`AndroidManifest.xml`)
- `INTERNET`, `ACCESS_NETWORK_STATE`: standard API/media connectivity.
- `com.android.vending.BILLING`: Google Play Billing v8.0.0 (`billing-ktx:8.0.0`).
- `CAMERA` (`android.hardware.camera`, `required="false"`): requested **on tap only** in `AvatarScreen.kt` for optional front-camera Avatar selfie capture.
- `RECORD_AUDIO`: requested **on tap only** in `AvatarScreen.kt` for optional Lip-Sync/voice sample recording.
- `POST_NOTIFICATIONS`: optional notifications permission.
- **NOT declared:** location, contacts, SMS, call log, phone state, `READ_MEDIA_*` / `MANAGE_EXTERNAL_STORAGE`, foreground services, exact alarms, full-screen intents, or ad IDs.
- **Factual note for review:** `android:allowBackup="true"` is currently set in `AndroidManifest.xml` (confirm before Production whether local auth/cache exclusions are desired).

## Ads
No ads. No ad SDK found in `android/app/build.gradle.kts`.

## Target audience
18 and over only. Not directed at children.

## Content rating (IARC)
App generates AI media from user input: Yes. Users can report content: Yes. Digital purchases: Yes.
No violence, gambling or sexual content offered by the app. Answer each IARC question truthfully in the Console.

## Additional App Content Declarations (source-backed drafts)
- **Financial features:** None (no banking, lending, crypto, trading, or P2P transfers; digital credits/subscriptions via Google Play Billing only).
- **Health apps:** Not a health or medical app.
- **Government apps:** Not affiliated with any government entity.
- **News app:** Not a news app.
- **Data safety URL consistency note:** Use the verified `/legal/privacy-policy.html` and `/legal/account-deletion.html` URLs listed above — do **NOT** copy the older `/privacy` or `/delete-account` paths referenced in `docs/operations/PLAY_CONSOLE_RELEASE_KIT_c2505c7.md`.

## App access
Sign-in required (Google). Owner enters a dedicated test account directly in Play Console; **never in the repository**.
Steps for reviewers: sign in; open templates or AI Avatar; open Wallet/Plans; Profile -> Delete Account.

## AI-generated content
In-app reporting is verified in code in both `StudioScreen.kt` (`Inappropriate Content`) and `AvatarScreen.kt` (`Likeness or voice consent concern`) calling `repository.reportContent(...)`. Owner confirms it on the real release build before submission.

## Owner-Only Legal, Identity & Payment Declarations (NOT automated)
Builders cannot complete or submit these:
1. Developer account identity/KYC, Personal vs. Organization status, creation date, and 12-tester/14-day eligibility check.
2. Merchant profile, bank account, tax/GST declarations, and Play Console payout setup.
3. Binding legal sign-off on Privacy Policy, Terms of Service, Refund Policy, and AI-processor DPA/service-provider terms for Data Safety "Sharing".
4. Final submission of Data Safety, Ads, Target Audience, IARC Content Rating, and App Content declarations.
5. Dedicated QA Google reviewer credentials entered directly in Play Console (App Access).
6. Final `google-services.json` / Play Integrity / production release attestation.
