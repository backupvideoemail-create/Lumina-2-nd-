# Feature Readiness Matrix (verified 2026-12-20)

> **Owner correction 2026-12-22:** Face Swap scenes, Motion Transfer and the other currently enabled customer-facing features are LIVE product features. Older readiness labels in this file do not mean the features are hidden or unavailable. Only Cinematic Avatar Reels remains Coming Soon. Do not invent model, quality, duration, resolution or performance claims.

Method: source read on `main` 9a73a4a, plus read-only calls to the public endpoints `/api/features/ai-avatar`, `/api/faceswap/scenes`, `/api/faceswap/config`, `/api/templates`. No paid generation was run, no flag was changed, no credits were spent.

Labels: LIVE-TESTED, RUNTIME-READY, FEATURE-GATED, CODE-ONLY, NOT-TESTED, COMING-SOON, BLOCKED.

| # | Feature | Source files | Customer workflow (from code) | Input / output | Provider route (verified in code) | Runtime gate (verified) | Generation test evidence | Customer-visible | Status | Public page |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Face Swap video, ready scenes | `FaceSwapModal.tsx`, `FaceSwapSceneGallery.tsx`, `faceSwapAdapter.ts`, `server.ts` `/api/faceswap/*` | Pick a scene, add 1-5 face photos, optional trim and 480p/720p, likeness permission, generate | Photos in, short video out (published scenes 8-15 s) | Higgsfield adapter, model `hf_mult_motion_control_flash`, workflow VIDEO_FACE_REPLACEMENT or MOTION_TRANSFER | 11 scenes published on the live site. Higgsfield gate needs `ENABLE_GENJUTSU_CUSTOMER_GENERATION` and `HIGGSFIELD_BILLING_VERIFIED` plus API key. These flags are server-private and were NOT readable from outside | 1 scene ("Music Hero Song") carries an admin test record: PASSED, 480p, 13 s, 2026-12-16. This is the app's own record. I did not run it | Yes (scenes list is public) | LIVE-TESTED for 1 scene by admin record. The other 10 scenes: RUNTIME-READY unverified | face-swap-video.html |
| 2 | Create Own (upload source video) | `FaceSwapModal.tsx` (isCreateOwn) | Upload MP4/MOV, add 1-5 face photos, trim, consent checkbox, generate | MP4/MOV, max 25 MB, min 4 s (guide: 4-30 s) | Same adapter | Same Higgsfield gate as row 1. Tutorial video published | No Create Own generation record found | Yes (tutorial published) | NOT-TESTED by me. Source complete | create-own-face-swap-video.html |
| 3 | AI Avatar: Create My Avatar | `CreateAvatarScreen.tsx`, `AvatarStudioShell.tsx`, server `/api/ai-avatar/profiles` | Upload 1 front photo, photo consent, optional voice sample and consent. Max 5 profiles | Photo in, saved profile | Local profile store | `/api/features/ai-avatar` live: `enabled:true`, source `runtime_config` | Not a generation | Yes | RUNTIME-READY | ai-avatar-studio.html |
| 4 | Mode A: Sing / Lip-Sync with My Audio | `LipSyncScreen.tsx`, `waveSpeedAvatarAdapter.ts` | Pick avatar, upload audio (MP3/WAV/M4A/AAC/OGG, 20 MB), live credit quote, generate | Photo + audio in, video out | WaveSpeed InfiniteTalk Fast | Live gate: `modeAReady:true`, `providerReady:true` (WaveSpeed key present and model registered) | No live generation evidence found | Yes | RUNTIME-READY (gate), NOT-TESTED (generation) | ai-avatar-lip-sync.html |
| 5 | Mode B: Speak My Script | `SpeakScriptScreen.tsx` | Type script (Hindi/English), AI preset voice or My Voice, optional visual direction | Text (+ voice sample) in, video out | Gemini TTS preset voices; OmniVoice clone for My Voice; InfiniteTalk | Live gate: `modeBReady`, `modeBPresetReady`, `modeBMyVoiceReady` all true | No live generation evidence found | Yes | RUNTIME-READY (gate), NOT-TESTED (generation) | ai-avatar-lip-sync.html |
| 6 | Custom Look / Head Swap | `CustomLookAvatarScreen.tsx` | Face photo, full-body photo (guide only), choose Avatar Look template, consent, prepare reusable look | Two photos + template in, prepared look out | WaveSpeed head-swap model | Live gate: `headSwapEnabled:true`, `headSwapReady:true`, daily limit 3, kill switch on, spend limit not reached | No live generation evidence found | Yes | RUNTIME-READY (gate), NOT-TESTED (generation) | ai-avatar-studio.html (section) |
| 7 | Cinematic Avatar Reels | `AvatarHomeScreen.tsx` | Disabled card | n/a | n/a | n/a | n/a | "Coming Soon" | COMING-SOON | Mentioned only as not available |
| 8 | Object Swap | `faceSwapAdapter.ts`, `pricingService.ts` (`hf_mult_replace_object_flash`), `server.ts` | Needs template driving video + 1 customer photo (role CUSTOMER_SOURCE_PHOTO). No iterative edit, no customization | Photo in, video out, 4-15 s, only 720p marked supported | Higgsfield `genjutsu-light/object-swap/v1.0` | Needs `ENABLE_GENJUTSU_OBJECT_SWAP_CUSTOMER_GENERATION` AND the base Higgsfield gate. Registry: `endpointVerificationStatus: PENDING_QUOTE`, `generationTestStatus: NOT_TESTED` | None | No Object Swap scene is published | FEATURE-GATED / NOT-TESTED | None. Draft only: `drafts/object-swap.md` |
| 9 | Motion Transfer | same files, models `hf_mult_motion_control_flash` (4-15 s) and `hf_genjutsu_motion_transfer_standard` (4-30 s) | Used as the engine behind dance scenes. One published scene (Village Surprise Dance) uses operation MOTION_TRANSFER | Photo in, video out | Higgsfield | Same Higgsfield gate | Same single admin test as row 1 is for a different scene | Only as a dance scene, no standalone customer feature | NOT-TESTED as a standalone feature | None. Draft only: `drafts/motion-transfer.md` |
| 10 | AI Video Templates | `templatesData.ts`, `TemplatesView.tsx`, `templateCatalogFilter.ts`, server catalog | Browse and open a scene, then face swap flow | Same as row 1 | Same as row 1 | Live `/api/templates` returns 6 photo templates and 0 video templates. The published video catalog is the 11 face swap scenes | See row 1 | Yes | RUNTIME-READY (catalog), generation as row 1 | ai-video-templates.html |
| 11 | New Year 2027 video templates | n/a | n/a | n/a | n/a | No New Year 2027 scenes published | n/a | No | BLOCKED until Owner uploads and approves them | None. Strategy: `drafts/new-year-2027-collection.md` |
| 12 | AI Photo Templates | `templatesData.ts`, `TemplatesView.tsx` | Pick template, upload photo | Photo in, photo out | Gemini image models | 6 photo templates live. Readiness status TEST_REQUIRED, last test UNTESTED, "live for customers" | None recorded | Yes | RUNTIME-READY, secondary | ai-photo-templates.html |

## Notes that change the advice
- The seed Face Swap data in `faceSwapData.ts` uses stock images and a third-party sample video. It is demo seed data and was NOT used as evidence for anything.
- `HIGGSFIELD_BILLING_VERIFIED`, `ENABLE_GENJUTSU_*` and API key status cannot be read from outside the server. Face Swap generation readiness is therefore only partly verified (one admin test record, dated 2026-12-16). Owner or the Primary Builder can confirm with the admin diagnostics screen.
- Credit prices differ per scene. The public pages do not quote prices, to avoid stale numbers.

## Owner reconciliation — 20 Dec 2026 (supersedes earlier "NOT-TESTED / draft only" decisions)

Source: Owner direction (this PR #26 final instruction) and the shared Notion SEO status page, sections 14-15.
The Owner personally checked the generation workflows and adapters and confirms successful generation. This is recorded as **OWNER-REPORTED live-generation evidence** (not a test run by Cloud; no credits were spent by Cloud).

| Feature | Public SEO status now |
|---|---|
| Face Swap preset scenes, Create Own, Create My Avatar, Lip-Sync, Speak My Script, Custom Look | Published pages; treated as available (Owner-confirmed) |
| Object Swap | Public page added (`ai-object-swap-video.html`) per Owner direction |
| Motion Transfer | Public page added (`ai-motion-transfer-video.html`), described through the dance / character-swap scenes that use it |
| New Year 2027 | Public collection page added (`new-year-2027-ai-video-templates.html`), no template names or counts |
| Cinematic Avatar Reels | Still "Coming Soon" in the app: NOT advertised |

**Open evidence mismatches to surface (not hidden):**
1. Public `/api/faceswap/scenes` (checked 20 Dec 2026) lists no scene titled or tagged New Year, no Object Swap scene, and only two scenes whose operation is MOTION_TRANSFER. `/api/templates` returned only photo templates. The live site may not yet show the Owner's New Year upload, or those items may be unpublished / on a newer deployment. Owner / Primary Builder should confirm the New Year 2027 templates are `published` and customer-visible; page copy deliberately avoids names and counts.
2. No Object Swap scene is visible publicly; the Object Swap page describes the workflow in general terms only. Primary Builder should confirm the exact customer path and wording.
3. Private provider flags remain unreadable from outside; no provider is named on public pages.


## Update 2026-12-25: FACE-SAFE v1.0 status for public claims
Base `main` @ `27d2ca2`. Public pages may state as AVAILABLE NOW (Primary Builder verified: 73/0 script checks, 773/0 npm tests, 25/0 Firestore rules tests, Owner manual test): Consent-Lock, Content-Guard (text checks, not full deepfake detection), in-app Reporting with admin review, Privacy-Lock, Payment-Trace, visible "AI Generated" label.

| Capability | Public wording allowed |
|---|---|
| LIVE-MATCH (live selfie, liveness, 1:1 face comparison) | "Coming Soon / under evaluation" only. Not active, not tested, nothing biometric collected. |
| Rs 1 Double Bonanza | "Launch offer, activation pending; not currently purchasable". |
| Cinematic Avatar Reels | Still Coming Soon (unchanged). |
| Invisible watermark, "undetectable", "guaranteed identity preservation", "approved by Google/Cashfree" | NOT allowed. |
Safety references on all feature pages link to `/faq.html#safety-privacy`; long safety text stays on the central FAQ, Terms and Privacy pages.
