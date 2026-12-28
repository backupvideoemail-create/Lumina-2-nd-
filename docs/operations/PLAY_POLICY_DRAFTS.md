# Play Console policy form drafts (NOT SUBMITTED; Owner must check each answer)

Sources: `AndroidManifest.xml`, `android/app/build.gradle.kts`, `public/legal/privacy-policy.html`,
`docs/operations/PLAY_CONSOLE_RELEASE_KIT_c2505c7.md`. Not verified on a real device or against SDK disclosures.

## URLs
- Privacy Policy: `https://ai-prime-studio.ai.studio/legal/privacy-policy.html` (never the homepage)
- Account deletion: `https://ai-prime-studio.ai.studio/legal/account-deletion.html`
- App contact website: `https://ai-prime-studio.ai.studio`

## Data safety
Encrypted in transit: Yes. Users can request deletion: Yes.

| Data | Collected | Purpose |
|---|---|---|
| Name, email, user ID; phone (optional) | Yes | Account management |
| Photos and videos (face photos, source clips, outputs) | Yes | App functionality |
| Voice or audio recordings (optional) | Yes | App functionality |
| Purchase history, payment references | Yes | App functionality, fraud prevention, legal records |
| Reports and consent records (user content) | Yes | Safety, compliance |
| Diagnostics and error logs | CHECK | Reliability |
| Device or other IDs (Firebase, App Check) | CHECK against Firebase's disclosure | Security |

"Shared": media goes to AI processors (Google Gemini, WaveSpeed AI, configured video providers) to make the output.
Play does not count a transfer to a service provider acting for you as sharing; Owner must confirm the provider terms
allow that answer.

## Ads
No ads. No ad SDK found in the Android build file.

## Target audience
18 and over only. Not directed at children.

## Content rating (IARC)
App generates AI media from user input: Yes. Users can report content: Yes. Digital purchases: Yes.
No violence, gambling or sexual content offered by the app. Answer each IARC question truthfully in the Console.

## App access
Sign-in required (Google). Owner enters a dedicated test account directly in Play Console; never in the repository.
Steps for reviewers: sign in; open templates or AI Avatar; open Wallet/Plans; Profile -> Delete Account.

## AI-generated content
In-app report option is present; the Owner confirms it on the release build.
