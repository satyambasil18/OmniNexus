#!/usr/bin/env bash
set -euo pipefail
PROJECT_ID="${PROJECT_ID:-encoded-entry-2ds98}"
REGION="${REGION:-asia-south1}"
echo "Scaling FixNexus AI to zero when idle (min-instances=0)..."
gcloud run services update fixnexus-ai --project="$PROJECT_ID" --region="$REGION" --min-instances=0
