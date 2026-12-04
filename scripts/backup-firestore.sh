#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" -ne 3 ]]; then
  echo "Usage: $0 <project-id> <gcs-bucket> <unique-export-prefix>" >&2
  exit 2
fi

project_id="$1"
bucket="$2"
export_prefix="$3"

if [[ -z "$project_id" || -z "$bucket" || -z "$export_prefix" ]]; then
  echo "Project ID, bucket, and export prefix must be non-empty." >&2
  exit 2
fi

if [[ "$export_prefix" == /* || "$export_prefix" == *".."* ]]; then
  echo "Export prefix must be a relative path without '..' segments." >&2
  exit 2
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "The Google Cloud CLI (gcloud) is required." >&2
  exit 127
fi

exec gcloud firestore export "gs://${bucket}/${export_prefix}" \
  --project="$project_id" \
  --database=yoshop
