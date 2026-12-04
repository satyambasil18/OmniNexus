#!/usr/bin/env bash
# One-command deploy from source to Cloud Run (uses the Dockerfile via Cloud Build).
# Usage: PROJECT_ID=my-project REGION=asia-south1 ./scripts/deploy-cloudrun.sh
set -euo pipefail
: "${PROJECT_ID:?Set PROJECT_ID}"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-fixnexus-ai}"

gcloud config set project "$PROJECT_ID" >/dev/null
gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --allow-unauthenticated \
  --port 8080 --cpu 1 --memory 1Gi \
  --min-instances 1 --max-instances 1 \
  --session-affinity --timeout 3600 \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest \
  --set-env-vars DEMO_MODE=true

URL=$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')
echo "Deployed: $URL"
curl -fsS "$URL/api/health" && echo
