#!/usr/bin/env bash
# Run once by the project owner in Google Cloud Shell. Safe to run again.
# Trusts only: this repository (by numeric ID), branch main, manual runs of the three Play workflows.
set -euo pipefail
PROJECT=ai-prime-studio
NUMBER=855598524398
SA=github-play-publisher@${PROJECT}.iam.gserviceaccount.com
REPO_ID=1402795691
REPO=$(curl -fsS "https://api.github.com/repositories/${REPO_ID}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["full_name"])')
POOL=github-play
PROVIDER=lumina

# Fail closed, before changing anything: this account needs no project-level role at all.
# A failed lookup also stops the script (set -e). Nothing is removed automatically.
ROLES=$(gcloud projects get-iam-policy "$PROJECT" --flatten "bindings[].members" \
  --filter "bindings.members:serviceAccount:${SA}" --format "value(bindings.role)")
if [ -n "$ROLES" ]; then
  {
    echo "STOPPED: ${SA} has project-level role(s) on ${PROJECT}:"
    printf '  %s\n' $ROLES
    echo "Owner action: Google Cloud Console -> IAM & Admin -> IAM -> project ${PROJECT} -> edit ${SA}"
    echo "-> remove the role(s) listed above, then run this script again. Nothing was changed."
  } >&2
  exit 1
fi

gcloud services enable androidpublisher.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project "$PROJECT"

gcloud iam workload-identity-pools describe "$POOL" --project "$PROJECT" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --project "$PROJECT" --location global --display-name "GitHub Play"

REFS=""
for f in play-check play-internal-upload play-manage; do
  REFS="${REFS}${REFS:+,}'${REPO}/.github/workflows/${f}.yml@refs/heads/main'"
done
CONDITION="assertion.repository_id=='${REPO_ID}' && assertion.ref=='refs/heads/main' && assertion.event_name=='workflow_dispatch' && assertion.workflow_ref in [${REFS}]"
MAPPING="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id"

ACTION=create-oidc
gcloud iam workload-identity-pools providers describe "$PROVIDER" --project "$PROJECT" --location global \
  --workload-identity-pool "$POOL" >/dev/null 2>&1 && ACTION=update-oidc
gcloud iam workload-identity-pools providers "$ACTION" "$PROVIDER" --project "$PROJECT" --location global \
  --workload-identity-pool "$POOL" --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping "$MAPPING" --attribute-condition "$CONDITION"

gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$PROJECT" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/${NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository_id/${REPO_ID}" >/dev/null

echo "--- WIF setup finished."
