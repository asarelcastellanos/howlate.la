#!/bin/sh
# Only start a read-only stream when a local browser is polling the dev server.
set -eu
mkdir -p .preview
while true; do
  if test -f .preview/request && find .preview/request -mmin -1 | grep -q .; then
    gcloud compute ssh howlate-collector --zone=us-west1-b --ssh-flag=-C --command='python3 -u -' < scripts/positions.py |
    while IFS= read -r snapshot; do
      find .preview/request -mmin -1 | grep -q . || break
      printf '%s\n' "$snapshot" > .preview/positions.tmp
      mv .preview/positions.tmp .preview/positions.json
    done
    sleep 10
  fi
  sleep 2
done
