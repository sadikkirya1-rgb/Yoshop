#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" -ne 3 ]]; then
  echo "Usage: $0 <project-id> <gcs-export-uri> <database-id>" >&2
  exit 2
fi

project_id="$1"
export_uri="$2"
database_id="${3:-yoshop}"

if [[ -z "$project_id" || -z "$export_uri" ]]; then
  echo "Project ID and export URI are required." >&2
  exit 2
fi

if [[ "$export_uri" != gs://* ]]; then
  echo "Export URI must begin with gs://." >&2
  exit 2
fi

echo "This will import $export_uri into project $project_id database $database_id."
read -r -p "Type RESTORE to continue: " confirmation
if [[ "$confirmation" != "RESTORE" ]]; then
  echo "Restore cancelled."
  exit 1
fi

gcloud firestore import "$export_uri" \
  --project="$project_id" \
  --database="$database_id"
