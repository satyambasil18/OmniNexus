#!/usr/bin/env bash
set -euo pipefail
PROJECT_ID="${PROJECT_ID:-encoded-entry-2ds98}"
REGION="${REGION:-asia-south1}"
echo "Warming FixNexus AI (min-instances=1) for demo window..."
gcloud run services update fixnexus-ai --project="$PROJECT_ID" --region="$REGION" --min-instances=1
