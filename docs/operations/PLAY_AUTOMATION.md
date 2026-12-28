# Google Play automation (package `com.aiprimestudio.app`)

Login target: GitHub OIDC -> Workload Identity Federation -> short-lived token. No key files, no secrets.

## P0 WIF & IAM Security Status (NOT VERIFIED / BLOCKED)
- **WIF authentication:** **NOT VERIFIED / BLOCKED** (a previous WIF workflow failed at STS authentication). Mark **PASS** only after a genuine successful GitHub Actions authentication test.
- **Project-level IAM roles:** **OWNER VERIFICATION REQUIRED** (previous Notion IAM evidence recorded an inherited **`Owner` (Legacy)** project-level role on `github-play-publisher@ai-prime-studio.iam.gserviceaccount.com`). Do **NOT** claim zero project-level roles until an actual IAM read-back confirms it.
- **Inherited `Owner` (Legacy) removal:** **OWNER ACTION.** Builders must never modify IAM or WIF without explicit Owner authorization.

## One-time setup (Owner)
1. **Remove inherited project-level role (`Owner` Legacy / any other project role)** from `github-play-publisher@ai-prime-studio.iam.gserviceaccount.com` in Google Cloud Console (`IAM & Admin -> IAM`, project `ai-prime-studio`), then verify via IAM read-back.
2. In Google Cloud Shell (project `ai-prime-studio`): run `scripts/play/setup_wif.sh`.
   It stops before changing anything if the service account still has any project-level role, and names the role.
3. Play Console -> Users and permissions -> `github-play-publisher` -> App permissions, **AI Prime Studio only**:
   keep `"View app information"`, `"Release apps to testing tracks"`, `"Manage testing tracks and edit tester lists"`, `"Manage store presence"`, `"View financial data"` (app level, for product read-back), and (only when approving DRAFT product sync) app-level product creation permission.
   Remove `"Admin (all permissions)"`, production release, signing, and unneeded account permissions.

## Workflows (GitHub -> Actions; `main` only, manual only)
| Workflow | What it does |
|---|---|
| `Play Read-only Check` | App details, fresh `edits.tracks.list`, release status, listings, and 7-SKU product read-back. Run this first after WIF passes. |
| `Play Internal Testing Upload (draft)` | Draft-only release on Internal Testing (`qa`). Needs the `Android CI Build` run ID of the current `main` commit. Fails closed if `qa` is missing (even if `internal` is reported). |
| `Play Listing, Products and Testers` | Dry run by default; type `APPLY` to save. Supports `listing` (text, icon, Feature Graphic, contact website), `testers` (Google Group), and `sync-products` (all 7 approved SKUs, DRAFT-only, zero activation, explicit IDs required). |

Listing text & Feature Graphic live in `play/listing/default/`. Approved prices & periods live in `play/approved_products.json`.

## P0 Track ID rule (`qa` fail-closed) and `versionCode`
- Official Google Play Developer API documentation identifies **`qa`** as the default Internal Testing track.
- The earlier screenshot showed `internal` without confirming whether it is a custom track.
- Therefore `scripts/play/play_api.py` runs fresh `edits.tracks.list`, prints **all** tracks and releases, and **fails closed if `qa` is absent — even when `internal` is present**. Never blindly replace `qa` with `internal` or upload to an unverified track name.
- Release `versionCode` = the `Android CI Build` run number, so each new run is higher. To upload again, start a new run (Re-run keeps the same number). Do not rename or recreate `android-build.yml`.

## 7-SKU Product Sync (`sync-products`, Primary-owned)
- Covers all 7 approved SKUs (3 subscriptions + ₹1 `P1D` single-cycle intro offer + 4 one-time top-ups).
- **Dry-run by default**, **idempotent** (skips matching existing records), **conflict-safe** (refuses to overwrite mismatched prices/periods), **never invents existing Base Plan/Offer/Purchase Option IDs** (supply via `--ids-json` with Owner-approved IDs), **DRAFT-only** (zero `.activate()` calls), and performs **mandatory API read-back** after `--apply`.
- Actual Google API writes to the financial catalogue require explicit Owner authorization. Activation and customer-facing monetization remain separately locked.

## Not automated / Reserved boundaries
- Product activation, price changes, production or open testing releases, purchases, refunds, wallet or credit changes.
- Email-list testers (API supports Google Groups only).
- Developer-account Website field (account owner only if API denies patch), Privacy Policy URL submission, IARC content rating, target audience, ads, app access test credentials, payments/bank/tax/identity/legal declarations.
- Real Play Store phone screenshots: **reserved for Cloud AI Account 2** from a genuine running Android build/device/emulator (zero fabricated or AI-generated screens).

## Final Tester-Readiness Stopping Point (Verify Before Closed Testing)
Do **NOT** auto-start Closed Testing, recruit testers, transfer account ownership, or publish to Production. Before choosing the testing route, the Owner must verify in Play Console:
1. Developer Account type (**Personal** vs. **Organization**) and exact account creation date.
2. Whether Google Play's **12 testers opted in for 14 continuous days** Closed Testing requirement applies to this account.
3. Internal Testing readiness (draft AAB, verified `qa` track, verified SKU read-back, legal URLs live, Cloud 2 real screenshots).
4. Legitimate **Organization account transfer** requirements (registered entity / D-U-N-S, verification, target account readiness) vs. completing Personal Closed Testing.

## RTDN (NOT TESTED)
1. Confirm the production host that serves `POST /api/billing/googleplay/rtdn`.
2. Owner runs `scripts/play/setup_rtdn.sh <endpoint>` in Cloud Shell and follows the printed steps.
3. Send a test notification from Play Console and verify server HTTP 200. Keep **`ALLOW_PLAY_CHANNEL_SPEND=false`**.

Policy form drafts: `docs/operations/PLAY_POLICY_DRAFTS.md`.

## Handoff between builders
Read `BUILDER_HANDOFF.md`, the Notion launch folder, and this file. Verify `main` SHA, branch, and open PR before editing. Never push directly to `main`, never auto-merge, never overlap active edits.
