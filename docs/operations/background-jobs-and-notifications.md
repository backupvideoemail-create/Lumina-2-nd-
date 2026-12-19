# Background jobs, previews and notifications — operations note

## What changed
1. **Background job advancer** (`src/services/jobs/backgroundJobAdvancer.ts`): every ~6 s the server calls the
   existing lease-protected `advanceGenerationIfNeeded` for jobs in `processing` with a provider handle.
   Jobs now finish and are saved even if the customer closed the app. No new provider logic; refunds,
   billing and idempotency are untouched. Disable with `BACKGROUND_JOB_ADVANCER=off`.
2. **Notifications** (`src/services/notifications/*`, `NotificationBell.tsx`): a hook in the database layer fires once
   when a generation becomes `completed` / `failed` and writes a bell entry (deterministic id => no duplicates
   across instances) and sends a Web Push. Admin announcements: `POST /api/admin/notifications/broadcast`
   `{ "title": "...", "body": "...", "link": "/templates", "sendPush": true }`.
3. **Template previews**: cards request the small 480p rendition (falls back to the original file), at most 3
   previews start downloading at once (all still autoplay muted/inline/loop), iPhone Safari is no longer
   treated as a fast link, and 480p + poster renditions are warmed in the background after boot.

## Cloud Run requirements (Owner action)
The in-process advancer only runs while the instance has CPU. Choose ONE:
- **A (simplest):** `min-instances=1` and CPU **always allocated** ("CPU is always allocated"), or
- **B (cheaper):** keep defaults and create a Cloud Scheduler job (every 1 minute) that calls
  `POST https://<service-url>/api/internal/advance-jobs` with header `x-cron-secret: <INTERNAL_CRON_SECRET>`.
  Several runs per minute can be added; the poll lease makes concurrent runs safe.

## Web Push setup (Owner action)
1. Firebase Console > Project settings > Cloud Messaging > Web Push certificates > generate key pair.
2. Set the **public** key as `FCM_VAPID_PUBLIC_KEY` on Cloud Run.
3. The Cloud Run service account needs permission to send FCM messages (Firebase Cloud Messaging API enabled;
   role `Firebase Cloud Messaging Admin` or equivalent).

## Firestore collections (server-only; clients have no rules access)
`user_notifications/{userId}/items`, `notification_broadcasts`, `notification_state`, `push_tokens`.

## Known limits
- Renditions are stored on the instance disk; a new instance rebuilds them (warm-up handles this). Persisting them
  to R2 is a recommended follow-up.
- HLS adaptive streaming (hls.js) is NOT part of this change.
