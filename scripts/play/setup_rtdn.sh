#!/usr/bin/env bash
# Owner-run, once, in Google Cloud Shell. Creates the RTDN topic and an authenticated push subscription.
# Usage: bash scripts/play/setup_rtdn.sh https://<confirmed-production-host>/api/billing/googleplay/rtdn
# It does not change the server, Play Console, billing flags or wallets.
set -euo pipefail
ENDPOINT="${1:?Pass the confirmed production endpoint URL}"
[[ "$ENDPOINT" == https://*/api/billing/googleplay/rtdn ]] || { echo "Unexpected endpoint path" >&2; exit 1; }
PROJECT=ai-prime-studio
NUMBER=855598524398
TOPIC=play-rtdn
PUSH_SA=play-rtdn-push@${PROJECT}.iam.gserviceaccount.com

gcloud services enable pubsub.googleapis.com --project "$PROJECT"
gcloud pubsub topics describe "$TOPIC" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud pubsub topics create "$TOPIC" --project "$PROJECT"
gcloud pubsub topics add-iam-policy-binding "$TOPIC" --project "$PROJECT" --role roles/pubsub.publisher \
  --member serviceAccount:google-play-developer-notifications@system.gserviceaccount.com >/dev/null
gcloud iam service-accounts describe "$PUSH_SA" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud iam service-accounts create play-rtdn-push --project "$PROJECT" --display-name "Play RTDN push"
gcloud iam service-accounts add-iam-policy-binding "$PUSH_SA" --project "$PROJECT" \
  --role roles/iam.serviceAccountTokenCreator \
  --member "serviceAccount:service-${NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com" >/dev/null
ACTION=create
gcloud pubsub subscriptions describe play-rtdn-push --project "$PROJECT" >/dev/null 2>&1 && ACTION=update
ARGS=(--push-endpoint "$ENDPOINT" --push-auth-service-account "$PUSH_SA" --push-auth-token-audience "$ENDPOINT")
[[ $ACTION == create ]] && ARGS+=(--topic "$TOPIC")
gcloud pubsub subscriptions "$ACTION" play-rtdn-push --project "$PROJECT" "${ARGS[@]}"

cat <<NEXT
Done. Still needed:
1. Production server environment: PUBSUB_AUDIENCE=$ENDPOINT
   and PUBSUB_SERVICE_ACCOUNT_EMAIL=$PUSH_SA   (Owner-approved deployment change)
2. Play Console -> Monetization setup -> topic projects/$PROJECT/topics/$TOPIC -> Send test notification
NEXT
