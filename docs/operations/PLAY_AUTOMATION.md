# Google Play automation (package com.aiprimestudio.app)

Login: GitHub OIDC -> Workload Identity Federation -> short-lived token. No key files, no secrets.

## One-time setup
1. Owner, in Google Cloud Shell (project `ai-prime-studio`): run `scripts/play/setup_wif.sh`.
   It stops before changing anything if the service account has any project-level role, and names the
   role. It removes nothing; the Owner removes the role in IAM and runs the script again.
2. Owner, Play Console -> Users and permissions -> the `github-play-publisher` user -> App permissions, AI Prime Studio only:
   keep "View app information", "Release apps to testing tracks", "Manage testing tracks and edit tester lists",
   "Manage store presence", "View financial data" (app level, for product read-back).
   Remove "Admin (all permissions)", production release, signing, and unneeded account permissions.

## Product read-back results
Each approved price is PASS, FAIL or NOT CONFIGURED; anything but all PASS fails the workflow.
- FAIL: wrong India price or billing period, inactive or unavailable product, wrong, inactive or
  unapproved offer.
- NOT CONFIGURED: missing SKU, base plan, purchase option or introductory offer.
- Double Bonanza has two separate rows: the INR 499 weekly renewal and the INR 1, 1-day, single-cycle
  introductory offer. Base Plan and Offer IDs are read from Play, never made up.

## Workflows (GitHub -> Actions; main only, manual only)
| Workflow | What it does |
|---|---|
| Play Read-only Check | App details, tracks, release status, listings, product read-back. Run this first. |
| Play Internal Testing Upload | Draft on Internal testing (`qa`). Needs the Android CI Build run ID of the current main commit. |
| Play Listing and Testers | Dry run by default; type `APPLY` to save. Listing text, icon, images, app contact website, or a tester Google Group. |

Listing text lives in `play/listing/default/`. Approved SKUs for read-back live in `play/approved_products.json`.

## Track ID and versionCode
- Google's docs give `qa` as the API name of Internal testing. The upload reads `edits.tracks.list` first, prints
  the tracks and stops if `qa` is missing. NOT TESTED against this app yet.
- Release `versionCode` = the `Android CI Build` run number, so each new run is higher. To upload again, start a new
  run (Re-run keeps the same number). Do not rename or recreate that workflow file: its run number would restart.
  If Play already holds a higher code, raise it in `android-build.yml` with a fixed offset.

## Not automated
- Creating or activating products, subscriptions, base plans, offers (base plan and offer IDs are not decided; never invent them).
- Production or open testing, purchases, refunds, wallet or credit changes.
- Email-list testers (API supports Google Groups only).
- Developer-account Website field (account owner only, in Play Console), Privacy Policy URL, content rating,
  target audience, ads, app access, payments, bank and tax.

## RTDN (NOT TESTED)
1. Confirm the production host that serves `POST /api/billing/googleplay/rtdn`.
2. Owner runs `scripts/play/setup_rtdn.sh <endpoint>` in Cloud Shell and follows the two steps it prints.
3. Send a test notification from Play Console and check the server log for HTTP 200. Keep `ALLOW_PLAY_CHANNEL_SPEND=false`.

Policy form drafts: `docs/operations/PLAY_POLICY_DRAFTS.md`.

## Handoff between builders
Read the Notion launch folder and this file, verify main SHA, branch and open PR, then continue. Never edit the same
files at the same time, never push to main, never merge.
