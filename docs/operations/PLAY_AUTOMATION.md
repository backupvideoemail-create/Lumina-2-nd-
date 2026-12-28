# Google Play automation (package `com.aiprimestudio.app`)

Login target: GitHub OIDC -> Workload Identity Federation -> short-lived token. No key files, no secrets.

## P0 Authentication, IAM & Play Readiness Status (Separated Evidence)
- **WIF token authentication:** **SUCCEEDED in the earlier live workflow** (GitHub OIDC -> Workload Identity Federation short-lived token exchange worked). Still re-confirm on the latest `main` commit during the next fresh `Play Read-only Check`.
- **Project-level IAM role audit:** **UNVERIFIED / OWNER VERIFICATION REQUIRED** (previous Notion IAM evidence recorded an inherited **`Owner` (Legacy)** project-level role on `github-play-publisher@ai-prime-studio.iam.gserviceaccount.com`). Do **NOT** claim zero project-level roles until an actual IAM read-back confirms it.
- **Inherited `Owner` (Legacy) removal:** **OWNER ACTION.** Builders must never modify IAM or WIF without explicit Owner authorization.
- **Play catalogue & track blockers:** **UNVERIFIED / OPEN** (fresh live `Play Read-only Check` on latest `main` is still required to confirm actual tracks [`qa` vs `internal`], all 7 SKU states/prices/Base Plan/Offer/Purchase Option IDs, and app-scoped Play Console permissions).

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
| `Play Read-only Check` | App details, fresh `edits.tracks.list`, release status, listings, and 7-SKU product read-back (all states, prices, Base Plan/Offer/Purchase Option IDs). Probes `qa` and `internal` with `edits.tracks.get`. A green run means the reads worked, **not** that Play is ready: check `Play readiness: READY/BLOCKED` in the step summary. Auth, HTTP (except 404 on a track probe), permission, malformed-response and runtime errors fail the run. Run on latest `main` to verify tracks & catalogue. |
| `Play Internal Testing Upload (draft)` | Draft-only release on Internal Testing (`qa`). Needs the `Android CI Build` run ID of the current `main` commit. Fails closed if `qa` is missing (even if `internal` is reported). |
| `Play Listing, Products and Testers` | Dry run by default; type `APPLY` to save. Supports `listing` (text, icon, Feature Graphic, contact website), `testers` (Google Group), and `sync-products` (all 7 approved SKUs, DRAFT-only, zero activation, `--ids-json` required for `--apply`, exact DRAFT read-back). |

Listing text & Feature Graphic live in `play/listing/default/`. Approved prices & periods live in `play/approved_products.json`.

## P0 Track ID rule (`qa` fail-closed) and `versionCode`
- Official Google Play Developer API documentation identifies **`qa`** as the default Internal Testing track.
- The earlier screenshot showed `internal` without confirming whether it is a custom track.
- Therefore `scripts/play/play_api.py` runs fresh `edits.tracks.list`, prints **all** tracks and releases, and **fails closed if `qa` is absent — even when `internal` is present**. Never blindly replace `qa` with `internal` or upload to an unverified track name.
- Release `versionCode` = the `Android CI Build` run number, so each new run is higher. To upload again, start a new run (Re-run keeps the same number). Do not rename or recreate `android-build.yml`.

## 7-SKU Product Sync (`sync-products`, Primary-owned)
- Covers all 7 approved SKUs (3 subscriptions + ₹1 `P1D` single-cycle intro offer + 4 one-time top-ups).
- **Existing IDs first:** reads existing Play Base Plan / Offer / Purchase Option IDs and **preserves** every matching existing ID.
- **Proposed stable IDs only for genuinely missing resources:** in dry-run, proposes deterministic Play-compliant IDs only when a resource does not exist in Play, validates format and **collisions** (against existing Play IDs and across the batch), and prints a ready-to-review JSON snippet.
- **Explicit Owner approval gate for writes:** `--apply` refuses to write if any missing item uses an unapproved proposed ID. Owner must supply `--ids-json` (approved IDs) AND `APPLY` confirmation in GitHub Actions.
- **Conflict-safe & DRAFT-only:** refuses to overwrite mismatched prices/periods, zero `.activate()` calls.
- **Exact DRAFT read-back verification (`reconcile_draft_sync`):** verifies every newly created item against its exact `DRAFT` state (`newSubscriberAvailability=False` / `availability=NO_LONGER_AVAILABLE`, exact IDs, period, recurrence, INR price, and listing when returned) and preserves pre-existing `SKIP` item states. **Exits non-zero on ANY read-back mismatch.**
- Activation and customer-facing monetization remain separately locked.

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
