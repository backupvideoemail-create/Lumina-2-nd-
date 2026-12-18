# AI Prime Studio — Production Cloud Run Update Preparation (`c2505c7`)

> **STOP / APPROVAL REQUIRED:** Do **NOT** execute traffic shift until Owner approves the exact revision, environment variable delta, and canary verification below.  
> **Rule:** Update ONLY the **existing** Cloud Run service (`ai-prime-studio-photo-video` in `asia-southeast1`, project `gen-lang-client-0525281130`). Create **zero** new Cloud Run services and **zero** new Firebase projects.

---

## 1. Current Verified State vs Target State (Read-Only Evidence, 2026-12-18)

| Target | Live State Verified | Notes |
| :--- | :--- | :--- |
| **Dedicated Cloud Run (`https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app`)** | Revision `ai-prime-studio-photo-video-00036-h5r` (`asia-southeast1`) | `/api/version` = HTTP 200 (`commitSha: UNVERIFIED/BLOCKED`, `catalogRevision: 0`); **`/api/features/ai-avatar` = HTTP 404 (`API_NOT_FOUND`)** |
| **Public Custom URL (`https://ai-prime-studio-photo-video.ai.studio`)** | Same revision `ai-prime-studio-photo-video-00036-h5r` | `/api/features/ai-avatar` = **HTTP 404 (`API_NOT_FOUND`)**; `/privacy`, `/terms`, `/delete-account` = HTTP 200 |
| **AI Studio Preview Runtime (`localhost:3000` / `ais-dev-...-00011-xfg`)** | Active (`asia-east1`) | `/api/version` = HTTP 200 (`catalogRevision: 50`, `firestore_authoritative`); **`/api/features/ai-avatar` = HTTP 200** (`enabled: true, providerReady: true, modeAReady: true, modeBReady: true, modeBPresetReady: true, modeBMyVoiceReady: true`) |
| **Target GitHub `main` Commit** | `c2505c7ee46b5b2109fa19777c49f52f66ebe255` (Android CI #204 PASS) | Includes Camera, Mic Recording, Avatar Profile, Mode A, Mode B (20 Preset AI Voices + My Voice), English-first Intro, Mode C `COMING SOON` |

---

## 2. Exact Environment & Secret Reuse Plan (Pending Owner Approval)

### Reused Unchanged (Zero Overwrite / Zero New Project)
- **Authoritative Firebase / Firestore:** `ai-prime-studio` (`855598524398`), database `(default)` (`FIRESTORE_DATABASE_ID=(default)`).
- **Authoritative R2 Bucket:** `lumina-prime-ai-media` (existing `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`).
- **Existing Secrets Preserved on Service:** `FIREBASE_SERVICE_ACCOUNT_KEY`, `GEMINI_API_KEY`, `WAVESPEED_API_KEY`, `RAZORPAY_*`, `HIGGSFIELD_*`, `ADMIN_SECRET_KEY`, billing/webhook config.
- **CPU / Billing Setting Preserved:** `--cpu-throttling` (Request-Based Billing).

### Proposed Non-Secret Env Flag Additions (`--update-env-vars` ONLY — NEVER `--set-env-vars` or `--clear-env-vars`)
1. `COMMIT_SHA=c2505c7ee46b5b2109fa19777c49f52f66ebe255` *(so `/api/version` proves exact deployed commit SHA)*
2. `GIT_BRANCH=main`
3. `AI_AVATAR_ENABLED=true` *(Owner approved: Mode A ON)*
4. `AI_AVATAR_MODE_B_ENABLED=true` *(Owner approved: Mode B Preset AI + My Voice ON; Mode C stays Coming Soon)*

> **Confirm Before Deploy:** Verify `WAVESPEED_API_KEY` and `GEMINI_API_KEY` are already bound on `ai-prime-studio-photo-video` (Step 2 below checks presence without printing secret values).

---

## 3. Exact Google Cloud Shell Execution Runbook (Run Only After Owner Approval)

### Step A — Export Full Read-Only Backup of Current Service `00036-h5r`
```bash
gcloud run services describe ai-prime-studio-photo-video \
  --project=gen-lang-client-0525281130 \
  --region=asia-southeast1 \
  --format=yaml > backup-ai-prime-studio-photo-video-$(date +%Y%m%d-%H%M%S).yaml

# Check that WAVESPEED_API_KEY & GEMINI_API_KEY keys exist on the service (prints ONLY key names, not secret values)
gcloud run services describe ai-prime-studio-photo-video \
  --project=gen-lang-client-0525281130 \
  --region=asia-southeast1 \
  --format="value(spec.template.spec.containers[0].env[].name)"
```

### Step B — Clone Exact `c2505c7` Commit & Build Image in Existing Project
```bash
rm -rf /tmp/lumina-deploy && git clone https://github.com/backupvideoemail-create/Lumina-2-nd-.git /tmp/lumina-deploy
cd /tmp/lumina-deploy
git checkout c2505c7ee46b5b2109fa19777c49f52f66ebe255
git rev-parse HEAD  # Must print: c2505c7ee46b5b2109fa19777c49f52f66ebe255

# Build container via Cloud Build using existing Dockerfile (Node 22 + system ffmpeg/ffprobe)
gcloud builds submit \
  --project=gen-lang-client-0525281130 \
  --tag=asia-southeast1-docker.pkg.dev/gen-lang-client-0525281130/cloud-run-source-deploy/ai-prime-studio-photo-video:c2505c7 \
  .
```
*(Note: If the service uses `gcr.io/gen-lang-client-0525281130/ai-prime-studio-photo-video`, check `spec.template.spec.containers[0].image` in Step A backup and match the same registry repository so no stray repo is created.)*

### Step C — Deploy Zero-Traffic Canary Revision (`--no-traffic --tag=canary`)
```bash
gcloud run deploy ai-prime-studio-photo-video \
  --project=gen-lang-client-0525281130 \
  --region=asia-southeast1 \
  --image="YOUR_MATCHED_IMAGE_TAG:c2505c7" \
  --no-traffic \
  --tag=canary \
  --cpu-throttling \
  --update-env-vars="COMMIT_SHA=c2505c7ee46b5b2109fa19777c49f52f66ebe255,GIT_BRANCH=main,AI_AVATAR_ENABLED=true,AI_AVATAR_MODE_B_ENABLED=true"
```

### Step D — Verify Canary Read-Only Before Switching Live Traffic
```bash
CANARY_URL="https://canary---ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app"
curl -sS "$CANARY_URL/api/version"
# Expected: commitSha="c2505c7ee46b5b2109fa19777c49f52f66ebe255", databaseMode="firestore_authoritative", serviceAccountProjectMatch="MATCH"

curl -sS -i "$CANARY_URL/api/features/ai-avatar"
# Expected: HTTP/2 200, {"enabled":true,"providerReady":true,"modeAReady":true,"modeBReady":true,"modeBPresetReady":true,"modeBMyVoiceReady":true,...}
```

### Step E — Route 100% Traffic After Canary Passes
```bash
gcloud run services update-traffic ai-prime-studio-photo-video \
  --project=gen-lang-client-0525281130 \
  --region=asia-southeast1 \
  --to-latest
```
Then verify both `https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app` and `https://ai-prime-studio-photo-video.ai.studio`:
```bash
curl -sS https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app/api/version
curl -sS -i https://ai-prime-studio-photo-video-221269328833.asia-southeast1.run.app/api/features/ai-avatar
curl -sS https://ai-prime-studio-photo-video.ai.studio/api/version
curl -sS -i https://ai-prime-studio-photo-video.ai.studio/api/features/ai-avatar
```

### Step F — Instant 1-Command Rollback (If Any Issue Appears)
```bash
gcloud run services update-traffic ai-prime-studio-photo-video \
  --project=gen-lang-client-0525281130 \
  --region=asia-southeast1 \
  --to-revisions=ai-prime-studio-photo-video-00036-h5r=100
```
