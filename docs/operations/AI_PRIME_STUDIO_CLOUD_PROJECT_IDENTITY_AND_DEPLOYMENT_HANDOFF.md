# AI PRIME STUDIO — CLOUD PROJECT IDENTITY, AUDIT RECONCILIATION & PERMANENT DEPLOYMENT HANDOFF

**Document Status:** Permanent Operations & Deployment Governance Reference  
**Audit Evidence Date:** `2026-12-18` *(see Section 6: Dated Evidence Rule)*  
**Authoritative Source Repository:** `backupvideoemail-create/Lumina-2-nd-` (`main`)  
**Master Protocol Alignment:** Reconciled with `master_requirement_ledger.md` (v2.4.0), `src/services/monitoring/cloudMonitoring.ts`, `scripts/ensure_canonical_firebase_config.mjs`, `scripts/verify_public_url_recovery.ts`, `docs/operations/CONFIGURATION_AUDIT.md`, and `docs/operations/OLD_URL_RECOVERY_CASE_AND_RUNBOOK.md`.  
**Scope Lock:** Documentation governance only — **NO runtime code, Firebase, R2, payment, Wallet, Android, or Cloud Run mutations are authorized by this file.**

---

> ## ⚠️ DATED AUDIT EVIDENCE NOTICE (MANDATORY FOR ALL FUTURE BUILDERS)
> All commit SHAs, bundle hashes, and Cloud Run revision IDs recorded in this document (`00038-jg5`, `00040-46c`, `ca89c3b8519c7188909163998206ec1a07fe34ca`, `c2505c7ee46b5b2109fa19777c49f52f66ebe255`) are **dated point-in-time audit evidence from `2026-12-18`**.  
> **Rule:** Before planning or executing any future release, migration, or hotfix, every Builder MUST re-verify the **latest live GitHub `main` HEAD**, the **latest live `/api/version` response**, and the **active Cloud Run revision serving 100% traffic** rather than assuming these `2026-12-18` values remain unchanged.

---

## 1. Authoritative vs Legacy Cloud Project Split

Live runtime checks (`verify_public_url_recovery.ts` + direct `/api/version` and `/api/features/ai-avatar` HTTP probes) and Owner Cloud Shell audit confirmed that **two separate GCP projects** currently host Cloud Run services named `ai-prime-studio-photo-video` in `asia-southeast1`:

| Dimension | **PRIMARY / AUTHORITATIVE** (`AI Prime Studio`) | **LEGACY / OLD HOSTING ONLY** (`Old Default Gemini Project`) |
| :--- | :--- | :--- |
| **GCP Project Display Name** | `AI Prime Studio` | `Old Default Gemini Project` |
| **GCP Project ID** | `ai-prime-studio` | `gen-lang-client-0525281130` |
| **GCP Project Number** | `855598524398` | `221269328833` |
| **Role in Production** | **Authoritative Live Web App, AI Avatar Mode A/B, Firebase/Firestore & Canonical Monitoring Target** | **Legacy Hosting / Backwards-Compatibility URL Only** |
| **Public Custom Domain** | `https://ai-prime-studio.ai.studio` *(declared `AUTHORITATIVE_CUSTOM_DOMAIN` in `src/services/monitoring/cloudMonitoring.ts`)* | `https://ai-prime-studio-photo-video.ai.studio` *(declared `LEGACY_CUSTOM_DOMAIN` in `src/services/monitoring/cloudMonitoring.ts`)* |
| **Direct Cloud Run URL** | `https://ai-prime-studio-photo-video-855598524398.asia-southeast1.run.app` | `https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app` |
| **Cloud Run Service & Region** | `ai-prime-studio-photo-video` (`asia-southeast1`) | `ai-prime-studio-photo-video` (`asia-southeast1`) |
| **Verified Revision (`2026-12-18`)** | `ai-prime-studio-photo-video-00038-jg5` | `ai-prime-studio-photo-video-00040-46c` |
| **Verified Git Commit (`2026-12-18`)** | `ca89c3b8519c7188909163998206ec1a07fe34ca` (`commitSource: env`, `gitBranch: main`) | `c2505c7ee46b5b2109fa19777c49f52f66ebe255` (`gitBranch: main`) |
| **Verified Build Timestamp (`2026-12-18`)** | `2026-12-17T16:57:20.711Z` | `2026-12-18T10:04:29.669Z` |
| **Verified JS Bundle (`2026-12-18`)** | `/assets/index-B3SbVdMc.js` | `/assets/index-GupXvNt3.js` |
| **`/api/version` Status (`2026-12-18`)** | `HTTP 200 OK` (`catalogRevision: 50`, `templateCount: 7`, `faceswapSceneCount: 19`, `databaseMode: firestore_authoritative`, `saMatch: MATCH`) | `HTTP 200 OK` |
| **`/api/features/ai-avatar` Status (`2026-12-18`)** | `HTTP 200 OK` (`enabled: true`, `providerReady: true`, `modeAReady: true`, `modeBReady: true`, `modeBPresetReady: true`, `modeBMyVoiceReady: true`, `source: runtime_config`) | `HTTP 404` (`API_NOT_FOUND`) |
| **Read-Only Parity Script Verdict** | **`9 PASS, 0 WARN, 0 FAIL`** (`npx tsx scripts/verify_public_url_recovery.ts`) | Reachable on legacy URL; lacks AI Avatar routes (`HTTP 404`) |

### Reconciliation with Earlier Historical Operations Docs
- **`docs/operations/CONFIGURATION_AUDIT.md` (`2026-11-19`) & `docs/operations/OLD_URL_RECOVERY_CASE_AND_RUNBOOK.md`:** Written before the Primary hosting deployment on `ai-prime-studio` (`855598524398` / `https://ai-prime-studio.ai.studio`) went live; those documents correctly recorded that `ai-prime-studio` (`(default)`) is the authoritative Firebase/Firestore project and `lumina-prime-ai-media` is the authoritative R2 bucket, while noting `gen-lang-client-0525281130` held older hosting (`00036-h5r`, later `00040-46c`). Those historical logs remain preserved untouched for audit traceability.
- **`docs/operations/CLOUD_RUN_DEPLOY_APPROVAL_c2505c7.md`:** **SUPERSEDED / DO NOT EXECUTE.** It targeted the older commit (`c2505c7`) and legacy project (`gen-lang-client-0525281130`) before Primary production on `ai-prime-studio` (`00038-jg5`) was verified live.

---

## 2. Shared Authoritative Infrastructure (Single Canonical Spine)

Regardless of domain history, **all production customer data, authentication, media storage, and mobile identity belong exclusively to one canonical stack**:

1. **Firebase Auth & Firestore Database:**
   - **Project ID / Number:** `ai-prime-studio` / `855598524398`
   - **Firestore Database ID:** `(default)` — strictly enforced fail-closed by `scripts/ensure_canonical_firebase_config.mjs` (`CANONICAL_FIRESTORE_DATABASE_ID = '(default)'`) and `src/services/db/database.ts`. Named/transient Firestore databases are forbidden.
   - **Verified Runtime Lock:** `/api/version` confirms `databaseMode: "firestore_authoritative"` and `serviceAccountProjectMatch: "MATCH"`.
2. **Object & Media Storage (Cloudflare R2):**
   - **Authoritative Bucket:** `lumina-prime-ai-media` (strictly preserved; never create or migrate buckets).
   - **Access Model:** Private customer uploads & generated outputs served through signed/authorized `/api/media/*` endpoints (`HTTP 200`, byte-range & CORP verified).
3. **Android / Play Console Application Identity:**
   - **Package Name:** `com.aiprimestudio.app` (debug suffix `.debug`), bound to Firebase project `ai-prime-studio` (`855598524398`).

---

## 3. Environment Variable Comparison (`31` vs `27`) & Secret Audit

Owner read-only Cloud Shell inspection verified the exact environment variable count delta between the two active Cloud Run revisions (without exposing any secret values):

- **Primary Revision (`ai-prime-studio` / `00038-jg5`):** **`31`** environment variables
- **Legacy Revision (`gen-lang-client-0525281130` / `00040-46c`):** **`27`** environment variables
- **Net Difference:** **`+4` variables on Primary only** (`0` inferred Legacy-only variables from `31 - 27 = 4`)

### The 4 Verified Primary-Only Environment Variables
1. `Cloud-Run-Project`
2. `Firebase-Project`
3. `Firestore-Database`
4. `WAVESPEED_API_KEY` *(plain environment variable currently configured on Primary; never print, log, or expose to client/APK)*

### Verified Shared Variables Present on Both Services
- Release/flag metadata vars including `COMMIT_SHA`, `GIT_BRANCH`, `AI_AVATAR_ENABLED`, and `AI_AVATAR_MODE_B_ENABLED` are confirmed present on **both** services (not part of the 4-item delta; verified via live `/api/version` metadata and Owner Cloud Shell comparison).
- Note on `secretKeyRef` inspection: Full side-by-side key-name and `valueFrom.secretKeyRef` vs plain-value comparison can be audited read-only in Cloud Shell at any time without printing secret values.

---

## 4. `"scratch"` Managed Deployment & Image Provenance Finding

Both Cloud Run services (`00038-jg5` in `ai-prime-studio` and `00040-46c` in `gen-lang-client-0525281130`) report `spec.template.spec.containers[0].image: "scratch"` in Cloud Run service metadata.

1. **Technical Meaning & Validity:**
   - `"scratch"` is a valid, normal representation for **Google AI Studio managed deployments / Cloud Run source-based automatic base-image builds** (`baseImageUri` + managed application layer overlay), rather than a custom `Dockerfile` push from an explicit Artifact Registry tag.
   - Live runtime proof from Primary `/api/version` confirms `ffmpegSource: "ffmpeg-static"` and `ffprobeSource: "ffprobe-installer"` (the Node package binaries), matching the AI Studio managed Node runtime build rather than a custom `Dockerfile` system `/usr/bin/ffmpeg` build.
2. **Image Digest & Cloud Build Provenance Status (`NOT VERIFIED` — Non-Blocking):**
   - Exact container `status.imageDigest` and historical Cloud Build records remain **`NOT VERIFIED`** because `gcloud` / IAM Cloud Run + Artifact Registry access is unavailable in the sandbox and Cloud Build API was intentionally not queried/enabled.
   - **Operational Conclusion:** `NOT VERIFIED` image provenance is **NOT a blocker** for the healthy, traffic-serving Primary production revision `00038-jg5`.

---

## 5. Mandatory Permanent Operational Rules (Hard Guardrails)

1. **Primary Cloud Run Is Already LIVE — NO Unnecessary Redeployment:**
   - `https://ai-prime-studio.ai.studio` (`ai-prime-studio` / `855598524398` / revision `00038-jg5`) is healthy and passes all `9/9` checks (`verify_public_url_recovery.ts`), serves `/api/version` at `ca89c3b8519c7188909163998206ec1a07fe34ca`, and serves `/api/features/ai-avatar` (`HTTP 200`, Mode A + Mode B ON).
   - **Rule:** Do **NOT** trigger any redeployment, Republish, or traffic shift unless a real new code release or Owner-approved maintenance requires it.
2. **Do NOT Copy the 4 Primary-Only Variables to Legacy:**
   - Never copy `Cloud-Run-Project`, `Firebase-Project`, `Firestore-Database`, or `WAVESPEED_API_KEY` into the Legacy project (`gen-lang-client-0525281130`). Keeping Legacy minimal avoids accidental cross-project misconfiguration, secret sprawl, or billing confusion.
3. **Do NOT Enable Cloud Build API Solely for Historical Audit Records:**
   - Do not enable `cloudbuild.googleapis.com` just to look up older build history for `"scratch"` managed deployments.
4. **`WAVESPEED_API_KEY` Secret Manager Migration = Owner-Approved Maintenance Only:**
   - Currently `WAVESPEED_API_KEY` resides as a plain server-side Cloud Run env var on `ai-prime-studio` (protected server-side; never shipped to browser bundles or Android APK).
   - Migrating `WAVESPEED_API_KEY` from a plain env var to Google Cloud Secret Manager (`secretKeyRef`) is **optional defense-in-depth hardening**, **NOT an emergency**, and **MUST ONLY** be executed as an **Owner-approved maintenance task** using:
     1. Read-only service YAML backup first,
     2. Creating the secret in Secret Manager (`ai-prime-studio`) + binding via `--set-secrets`,
     3. Deploying a zero-traffic canary revision (`--no-traffic --tag=canary`),
     4. Verifying `/api/version`, `/api/features/ai-avatar`, and AI Avatar health before shifting traffic, and only removing the duplicate plain env var after verification.
5. **No Silent Scope / Config Mutations:**
   - Never overwrite Firestore `(default)` (`ai-prime-studio`), Cloudflare R2 (`lumina-prime-ai-media`), Razorpay/Cashfree/Google Play Billing adapters, Wallet ledgers, or Android Firebase configs (`google-services.json`).
   - Never commit, push, or merge documentation or code changes without explicit Owner inspection of the diff and approval.

---

## 6. Future Task Pre-Flight Checklist (Read-Only Before Any Action)

Before any Builder starts a new deployment, hotfix, or audit task on this project:

1. Verify live GitHub `main` HEAD commit SHA (never assume `ca89c3b...` is still HEAD).
2. Run read-only production verification:
   ```bash
   npx tsx scripts/verify_public_url_recovery.ts
   curl -sS https://ai-prime-studio.ai.studio/api/version
   curl -sS https://ai-prime-studio.ai.studio/api/features/ai-avatar
   ```
3. Confirm the active revision and `commitSha` live on `ai-prime-studio` (`https://ai-prime-studio.ai.studio` / `ai-prime-studio-photo-video-855598524398.asia-southeast1.run.app`).
4. Treat `CLOUD_RUN_DEPLOY_APPROVAL_c2505c7.md` as historical/superseded; target only `ai-prime-studio` (`855598524398`) for authoritative Cloud Run operations unless explicitly instructed otherwise by the Owner.
