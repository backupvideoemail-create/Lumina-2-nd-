# BUILDER_HANDOFF.md — AI Prime Studio

**Purpose:** One shared handoff record so only one builder implements at a time and a second builder can resume safely without duplicate work.

**Project:** Jai Radha Rani AI Business / AI Prime Studio  
**Repository:** `backupvideoemail-create/Lumina-2-nd-`  
**Default branch:** `main`  
**Primary application & Google Play launch builder:** Google AI Studio (Primary)  
**Deferred specialist (screenshots / proven backend gaps):** Cloud AI Account 2  
**Read-only standby:** Cloud AI Account 1  
**Independent coordinator/reviewer:** ChatGPT  
**Owner / approval authority:** Owner

> **Important:** This document is a handoff contract, not proof that a workflow, API, permission, or deployment works. Always refresh GitHub and relevant console evidence before acting.

---

## 1. Single-active-builder lock

| Role | Current mode | May edit implementation? |
|---|---|---:|
| Google AI Studio (Primary) | **ACTIVE — SOLE PRIMARY BUILDER** | Yes, for all technically achievable launch, Android, Gradle/JUnit CI, 7-SKU/listing automation, brand assets & docs |
| Cloud AI Account 2 | **PAUSED / DEFERRED SPECIALIST** | **No**, until Primary completes & hands off a specific gap (real runtime phone screenshots, proven backend/RTDN/WIF gaps) |
| Cloud AI Account 1 | **STANDBY — READ ONLY** | **No**, until Owner explicitly activates takeover |
| ChatGPT | Independent manager/reviewer | No competing implementation while Primary is active |

### Non-negotiable coordination rules

1. At any moment, only **one active builder** may perform implementation for this Google Play automation workstream (currently **Google AI Studio Primary**; Cloud AI Account 2 is paused/deferred; Cloud AI Account 1 is read-only standby).
2. Cloud 1 must not create/edit branches, files, commits, PRs, workflows, GitHub variables/secrets, Google Cloud IAM, Play Console permissions, or make API calls while in STANDBY.
3. Cloud 1 may read this file, the linked Notion source, repository metadata, branches, commits, and PRs. Its report must be read-only.
4. Cloud 1 starts implementation only after the Owner sends this exact activation phrase: **`ACTIVATE CLOUD 1 — TAKEOVER`**.
5. Any active builder must stop implementation and report its checkpoint before another builder takes over. Do not let multiple builders edit the same task concurrently.
6. A quota/session limit is not a handoff by itself. The Owner explicitly activates Cloud 1 after the checkpoint is available.
7. Never overwrite unsaved workspace work. If workspace diff or ownership is unclear, stop and ask the Owner for the safest handoff.
8. No direct push to `main`, no force-push, no automatic merge, and no production deployment. Builders work on task branches and open PRs; Owner controls merge/deploy.

---

## 2. Source of truth — read before every task or takeover

**Notion Master Status / Runbook folder:**  
https://app.notion.com/p/4439d4fcd24381e394d5c5e55b0944aa

Read the current contents and attached files in that folder, especially:
- `AI_PRIME_STUDIO_GOOGLE_PLAY_LAUNCH_MASTER_STATUS_2026-12-27.md`
- `AI_PRIME_STUDIO_CLOUD_PLAY_CONSOLE_ACCESS_AUTOMATION_RUNBOOK_v1.0_2026-12-27.md`
- `AI_PRIME_STUDIO_GOOGLE_PLAY_PERMISSION_MATRIX_TRACK_ID_CORRECTION_2026-12-27.md`

Also obey the latest Owner-approved project sources and applicable addenda. If two sources conflict, stop, report the exact conflict, and do not silently choose or rewrite a decision.

### Verified project identifiers

- Google Play app: `AI Prime Studio`
- Package: `com.aiprimestudio.app`
- Developer Account ID: recorded in the Notion source (not repeated in this public repository)
- Google Cloud project ID: `ai-prime-studio`
- Google Cloud project number: `855598524398`
- Dedicated Service Account: `github-play-publisher@ai-prime-studio.iam.gserviceaccount.com`
- Repository: `backupvideoemail-create/Lumina-2-nd-`

Do not ask the Owner to repeat these recorded values.

---

## 3. Current task ownership and checkpoint

### Current workstream

**Workstream:** Google Play launch readiness, Android billing/CI hardening, 7-SKU DRAFT automation, Store Listing & brand rollout (`com.aiprimestudio.app`).  
**Assigned active primary builder:** **Google AI Studio (Primary)**.  
**Deferred specialist:** **Cloud AI Account 2** (paused; reserved for genuine runtime Play Store phone screenshots and proven backend/RTDN gaps).  
**Standby builder:** **Cloud AI Account 1** (read-only).  
**Current Owner instruction:** Primary completes the remaining Master Plan corrections via PR-only workflow. Do not touch PR #42, protected backend/financial files, IAM/WIF, or push directly to `main`.

### Latest recorded repository evidence — must refresh before editing

- Latest confirmed green `main` commit (Android CI + Play Tools CI passed): `5359c7838dcc176ada8b66d94359a6214ca304fa`
- Open/separate PR #42: **do not modify** without assigned ownership and Owner approval.
- Earlier historical checkpoint (27–28 Dec 2026): PR #41 on branch `cloud-ai/play-internal-upload-on-2885552` (base `2885552071c472a3413241ef94f9036832bf23cf`). See Section 8 for historical record.
- Older unrelated PRs noted on 27 Dec 2026: PR #39 (`fix(firebase): set canonical Firestore database ID`, marked stale — do not merge), PR #18 and PR #16 (older Avatar Studio image-only PRs).

**Before pushing or opening a PR from a git-enabled environment, always fetch current `main`, branches, open PRs, and workflow runs.**

| Checkpoint field | Current value |
|---|---|
| Active primary builder | **Google AI Studio (Primary)** |
| Deferred specialist | Cloud AI Account 2 (paused — real runtime screenshots & proven backend/RTDN gaps only) |
| Read-only standby | Cloud AI Account 1 |
| Active task | Final Master Plan corrections: DRAFT-only read-back verification (`play_api.py`), missing-ID proposal/collision guard, catalog read-only reporting, handoff/doc accuracy, PWA logo verification |
| Latest confirmed green commit (`main`) | `5359c7838dcc176ada8b66d94359a6214ca304fa` (Android CI + Play Tools CI PASS) |
| Workflow rule | **PR-only** (no direct push to `main`, no auto-merge, no edits to PR #42) |
| WIF token authentication | **SUCCEEDED in the earlier live workflow** (re-verify on latest `main` during next fresh `Play Read-only Check`) |
| Project-level IAM role audit | **UNVERIFIED / OWNER ACTION REQUIRED** (prior Notion record showed inherited `Owner` Legacy role; zero project-level roles not yet confirmed by IAM read-back) |
| Play catalogue & track blockers | **UNVERIFIED / OPEN** (fresh live `Play Read-only Check` required on latest `main` for `qa` vs `internal` & all 7 SKU states/prices/IDs) |
| Current implementation status | **Primary final corrections complete locally; awaiting git PR push & fresh live `Play Read-only Check`** |

---

## 4. Google Play automation acceptance requirements

The active builder (currently **Google AI Studio Primary**; Cloud 2 deferred; Cloud 1 only after explicit takeover) must implement and report the following, without expanding into unrelated work:

### Authentication and identity — SEPARATED SECURITY STATUS
- **WIF token authentication:** **SUCCEEDED in the earlier live workflow** (short-lived GitHub OIDC -> WIF access token exchange succeeded). Still re-verify on latest `main` during the next fresh `Play Read-only Check`.
- **Project-level IAM role audit:** **UNVERIFIED / OWNER VERIFICATION REQUIRED** (previous Notion IAM evidence recorded an inherited **`Owner` (Legacy)** project-level role on `github-play-publisher@ai-prime-studio.iam.gserviceaccount.com`). Do **NOT** claim zero project-level roles; mark **PASS** only after an actual IAM read-back confirms it.
- **Inherited `Owner` (Legacy) removal: OWNER ACTION.** Builders must never modify IAM or WIF without explicit Owner authorization.
- **Play catalogue & track blockers:** **UNVERIFIED / OPEN** (tracks, 7-SKU states/prices/IDs, and app-scoped Play permissions still require fresh live `Play Read-only Check` verification).
- Target architecture remains GitHub Actions OIDC + Google Cloud Workload Identity Federation (WIF) + short-lived Service Account impersonation. No `PLAY_SERVICE_ACCOUNT_JSON`, no downloaded JSON private keys, and numeric repo ID/branch/`workflow_dispatch` restrictions only.
- Play Console access must be limited to the AI Prime Studio app (no Account Admin, global all-app access, or unrelated account ownership permissions).

### Internal Testing upload — P0 TRACK RULE
- Manual `workflow_dispatch` only, from `main`.
- Default documented Internal Testing API track is **`qa`**. Run a fresh `edits.tracks.list`, report every track returned, and **fail closed if `qa` is absent** — even if `internal` is reported — until Play Console confirms whether `internal` is a custom track or the official track. Never blindly replace `qa` with `internal`.
- Draft-only release. No option that can automatically complete/roll out a release.
- Require a successful Android CI run and verify exact SHA provenance against the checked-out `main` SHA.
- Download and validate both `app-release-aab` and `release-verification-manifest` from the same CI run.
- Fail closed for missing artifacts, mismatched SHA, invalid package, invalid version code, invalid manifest, or non-success CI.
- No actual upload in CI/mock tests. Live draft upload requires separate explicit Owner approval.

### Primary-owned 7-SKU & Store Listing automation + JUnit CI
- **All 7 approved SKUs (`sync-products`):** reads existing Play IDs first and preserves them, generates deterministic proposed stable IDs only for genuinely missing resources with collision validation, dry-run default, idempotent, DRAFT-only creation (zero activation), explicit Owner approval required for `--apply` (`--ids-json` + `APPLY`), and exact DRAFT read-back verification that exits non-zero on any mismatch.
- **Store Listing automation:** listing text, contact website, icon, Feature Graphic (`1024x500`), tester-group prep, dry-run, apply guard, and read-back verification.
- **Android JUnit CI:** `junit:junit:4.13.2` in `android/app/build.gradle.kts` and `./gradlew testDebugUnitTest` executed inside existing GitHub Actions `android-build.yml`.
- **Real Play Store phone screenshots:** reserved for **Cloud AI Account 2** from a real running Android build/device/emulator (zero fabricated or AI-generated screens).

### Tests and evidence
- Safe mocked tests for SHA/run provenance, manifest validation, draft-only status, `qa`-missing/`internal`-only fail-closed guard, and 7-SKU idempotent DRAFT-only product sync.
- Keep GitHub Actions token permissions minimal and pin third-party Play Actions to immutable 40-char commit SHAs.
- Report source/unit/mock/CI/Console/API/live/device evidence separately. Mock PASS or CI PASS is not proof of live Play Console upload or production readiness.

---

## 5. Product, billing, privacy, and production locks

These are binding safeguards; do not change them as part of automation setup:

- Preserve the seven approved Play product IDs, prices, periods, introductory offer, credits, expiry, Central Pricing, and 40% markup exactly as recorded in the Notion Master Status.
- Do not invent Base Plan IDs or Offer IDs. Read and reconcile actual Console values.
- `ALLOW_PLAY_CHANNEL_SPEND=false` remains locked until real Play Integrity + Firebase App Check verification, backend allowlist validation, and explicit Owner approval.
- PLAY and WEB wallet/credit buckets remain separate. Do not pool them without written policy confirmation.
- Cashfree subscription flags and Double Bonanza live activation flags remain OFF; do not enable Razorpay fallback.
- Do not perform real purchases, refunds, cancellations, subscription activation, wallet/credit mutations, paid AI calls, production Rules deployments, signing-key changes, production publication, or production rollout without explicit Owner approval.
- Never replace a Privacy Policy URL with the homepage. Verify the actual public legal page and data disclosures before any submission.
- Developer-account identity, merchant/payment profile, bank/tax/legal declarations, and final production attestation remain Owner/legal-account-holder actions.

---

## 6. Cloud 1 read-only standby checklist

While the active primary builder (currently Google AI Studio Primary) is active, Cloud 1 may only:

- Read this handoff file and the Notion Master Status/Runbook.
- Inspect repository metadata, branch names, commits, open PRs, CI status, and relevant workflow files without changing anything.
- Understand the WIF design and the acceptance requirements.
- Prepare a concise read-only report identifying the current active task, branch, base SHA, head SHA, PR, completed items, pending items, and blockers.
- Identify possible conflicts or missing evidence and report them to the Owner.

Cloud 1 must not:
- edit files or workflows;
- create branches, commits, PRs, issues, or comments;
- push, merge, rebase, reset, cherry-pick, or close anything;
- change GitHub secrets/variables or repository settings;
- change Google Cloud IAM/WIF or Play Console permissions;
- upload AABs or call live Play APIs.

---

## 7. Explicit takeover protocol

Cloud 1 may implement only after the Owner sends **`ACTIVATE CLOUD 1 — TAKEOVER`**.

Then follow this sequence:

1. Confirm the active builder has stopped editing and supplied its final checkpoint. If not, do not proceed.
2. Re-read the Notion Master Status, Runbook, and this file.
3. Fetch latest `main` SHA, all relevant branches, open PRs, PR base/head SHAs, and CI runs.
4. Compare the actual repository state with the last checkpoint. Do not trust stale chat summaries.
5. Check for uncommitted/unsaved workspace changes. Never reset, pull over, overwrite, or discard them blindly.
6. If work is already committed to a task branch, continue from that branch only if its owner/status and base SHA are verified and no one else is editing it. Otherwise create a new task branch from the verified current `main` using the required naming convention: `cloud-ai/<task>-on-<baseSHA>`.
7. Change only the remaining files required by the acceptance criteria. Do not redo completed work or run repeated passing tests without reason.
8. Open/update a PR for Owner review. Do not merge or deploy.
9. Update this handoff file with the new verified checkpoint and report exact evidence.

If the branch has diverged, the PR has changed, or workspace state is ambiguous, stop and report before editing.

---

## 8. Required checkpoint update format

The active builder must update this section at each meaningful handoff, before stopping or when asked by the Owner.

### Latest handoff checkpoint (ACTIVE — Google AI Studio Primary)

- Timestamp (Asia/Kolkata): 28 Dec 2026 (Final remaining Master Plan corrections)
- Active primary builder: **Google AI Studio (Primary)**
- Deferred specialist: Cloud AI Account 2 (paused — real Play Store phone screenshots + proven backend/RTDN gaps only)
- Read-only standby: Cloud AI Account 1 (no takeover phrase received)
- Owner activation phrase received (if Cloud 1 takeover): NO
- Task status: Final corrections applied locally; **PR-only** (no direct push to `main`; PR #42 untouched)
- Latest confirmed green `main` commit: `5359c7838dcc176ada8b66d94359a6214ca304fa` (Android CI + Play Tools CI PASS)
- WIF token authentication: **SUCCEEDED in the earlier live workflow** (re-verify on latest `main` via fresh `Play Read-only Check`)
- Project-level IAM role audit: **UNVERIFIED / OWNER ACTION REQUIRED** (inherited `Owner` Legacy role recorded earlier)
- Play catalogue & track blockers: **UNVERIFIED / OPEN** (`qa` vs `internal`, 7-SKU IDs/prices/states require fresh live `Play Read-only Check`)
- Completed in this round: exact DRAFT read-back verification exiting non-zero on mismatch (`reconcile_draft_sync`), existing-ID preservation + deterministic proposed IDs only for missing resources + collision validation + explicit Owner approval gate for `--apply`, full `describe_catalog` output (including one-time Purchase Option IDs & prices), consistent `BUILDER_HANDOFF.md` & `PLAY_AUTOMATION.md` updates, read-only PWA logo verification against Official Logo Master v2
- Remaining work / exact next step: open PR from git-enabled environment for these final corrections, merge via Owner approval, then run fresh live `Play Read-only Check` on latest `main`; Owner completes IAM audit and explicit approval gates
- Open backend security issue (Cloud 2 deferred): `src/services/billing/googlePlayService.ts` still reads `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (needs Owner approval to migrate)
- Confirmation no merge/deploy/live spend occurred: Confirmed — zero merge, deploy, activation, live upload, purchase, refund, or IAM/WIF mutation

### Historical checkpoint (Superseded — Cloud 2 PR #41)

- Timestamp (Asia/Kolkata): 28 Dec 2026, after independent review of PR #41
- Builder handing off: Cloud AI Account 2 (historical record; now paused/deferred)
- Builder receiving: Google AI Studio (Primary) took over primary implementation under the approved Single Master Implementation Plan
- Owner activation phrase received (if Cloud 1 takeover): NO
- Task status: Superseded by Primary Master Plan work (`5359c7838dcc176ada8b66d94359a6214ca304fa`). Historical evidence preserved below
- `main` SHA: `2885552071c472a3413241ef94f9036832bf23cf`
- Task branch: `cloud-ai/play-internal-upload-on-2885552`
- Branch base SHA: `2885552071c472a3413241ef94f9036832bf23cf`
- Branch head SHA: see PR #41
- Workspace diff / unsaved changes: None after push
- Files changed: see list below
- PR: https://github.com/backupvideoemail-create/Lumina-2-nd-/pull/41
- CI: see the checks on PR #41 for the current head
- Tests PASS: 29 mocked tests in `scripts/play/test_play_api.py` (local)
- Tests FAIL: None
- Tests NOT RUN: WIF login, any live Play API call, upload, listing apply, RTDN
- Live API / Console evidence: NOT TESTED
- Completed work: WIF workflows, read-only check (tracks, products, base plan/offer IDs), draft-only upload, listing/testers dry run, `versionCode` from CI run number, release verification in CI, RTDN setup script (not run), policy drafts (not submitted), old handoff log marked historical
- Remaining work / exact next step: Owner merges PR #41; waits for a green `main` CI; runs `scripts/play/setup_wif.sh`, then `Play Read-only Check`. Then a draft upload needs separate approval. Product creation is not implemented
- Open issue: the backend (`src/services/billing/googlePlayService.ts`) still reads `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` for purchase verification. Moving it off a JSON key is a production security change and needs Owner approval
- Blockers / Owner-only action: merge; WIF setup; narrow Play permissions; developer-account Website field; screenshots and feature graphic
- Confirmation no merge/deploy/live spend occurred: Confirmed for this builder: no merge, deploy, live upload or spend

Files changed against `main`:

- `M .github/workflows/android-build.yml`
- `A .github/workflows/play-check.yml`
- `A .github/workflows/play-internal-upload.yml`
- `A .github/workflows/play-manage.yml`
- `A .github/workflows/play-tools-test.yml`
- `A BUILDER_HANDOFF.md`
- `M android/app/build.gradle.kts`
- `M docs/operations/BUILDER_HANDOFF_LOG.md`
- `A docs/operations/PLAY_AUTOMATION.md`
- `A docs/operations/PLAY_POLICY_DRAFTS.md`
- `A play/approved_products.json`
- `A play/listing/default/full_description.txt`
- `A play/listing/default/images/README.md`
- `A play/listing/default/short_description.txt`
- `A play/listing/default/title.txt`
- `A scripts/play/play_api.py`
- `A scripts/play/requirements.txt`
- `A scripts/play/setup_rtdn.sh`
- `A scripts/play/setup_wif.sh`
- `A scripts/play/test_play_api.py`

### Builder report template

```text
BUILDER HANDOFF REPORT
Builder:
Role:
Timestamp (Asia/Kolkata):
Task:
main SHA:
Task branch:
Branch base SHA:
Branch head SHA:
Workspace diff / unsaved changes:
Files changed:
Commits:
PR:
CI run + result:
Source/unit/mock tests:
Live API / Console / device evidence:
Completed:
Remaining:
Blockers:
Exact next step:
Merge/deploy/live actions performed: NONE (unless Owner-approved and evidenced)
```

---

## 9. Owner approval gates

The following always require explicit Owner approval:
- GitHub PR merge or direct changes to `main`.
- Google Cloud IAM, WIF trust expansion, Service Account role escalation, or credential changes.
- Play Console permission escalation.
- Actual Play API write/upload or release completion.
- Production publishing/rollout.
- Purchases, refunds, subscription activation, wallet/credit changes, or paid provider spend.
- Production Firebase/Firestore/R2 changes, signing-key changes, or destructive data operations.

**Default when uncertain: STOP, preserve state, report evidence, and ask one specific question.**

---

## 10. Change log

- 27 Dec 2026: Initial handoff contract prepared from the current Owner instructions, Notion Google Play Master Status/Runbook, and available repository metadata. Exact active Cloud 2 branch/head/workspace diff remain unverified and must be refreshed before implementation or takeover.
- 28 Dec 2026: Added to the repository; checkpoint filled; track ID corrected to `qa`.
- 28 Dec 2026 (Master Plan Execution — Primary): Ownership updated to **Google AI Studio Primary** as sole active builder with **Cloud AI Account 2** paused/deferred (reserved for genuine runtime Play Store phone screenshots and proven backend/RTDN gaps). Enforced fail-closed `qa` verification (rejecting `internal`-only match), added Primary-owned 7-SKU DRAFT-only `sync-products` automation, added `junit:junit:4.13.2` + `testDebugUnitTest` CI step, and generated Play/Android launcher assets + `1024x500` Feature Graphic from untouched Official Logo Master v2.
- 28 Dec 2026 (Final Remaining Corrections — Primary, post-`5359c7838dcc176ada8b66d94359a6214ca304fa`): Fixed `sync-products` read-back to use strict `reconcile_draft_sync` (exact DRAFT verification, exits non-zero on any mismatch); added existing-ID preservation + deterministic proposed IDs only for genuinely missing resources with collision checks and explicit `--ids-json` Owner approval gate for `--apply`; enriched `describe_catalog` with subscription prices and one-time Purchase Option IDs/prices/states; separated **WIF token auth success (earlier live workflow)** from **unverified project-level IAM audit (`Owner` Legacy)** and **open Play catalogue/track blockers**; aligned all active-builder sections of `BUILDER_HANDOFF.md` to Google AI Studio Primary; verified existing PWA logo assets read-only against Official Logo Master v2. PR-only workflow preserved; PR #42 and protected backend/financial files untouched.
