#!/usr/bin/env bash
# Needs `az login` and `gh auth login`. Run once, from this folder.
set -euo pipefail
: "${REPO:?owner/name}" "${GEMINI_API_KEY:?}" "${AGENT_GITHUB_TOKEN:?}"
RG=${RG:-rg-debug-agent}; APP=ci-debug-agent
WEBHOOK_SECRET=$(openssl rand -hex 32); API_TOKEN=$(openssl rand -hex 32)

az extension add -n containerapp --upgrade
az containerapp up -n "$APP" -g "$RG" -l "${LOCATION:-centralindia}" --source . --ingress external --target-port 3000
az containerapp secret set -n "$APP" -g "$RG" -o none --secrets \
  gemini="$GEMINI_API_KEY" github="$AGENT_GITHUB_TOKEN" webhook="$WEBHOOK_SECRET" api="$API_TOKEN"
az containerapp update -n "$APP" -g "$RG" -o none --min-replicas 1 --max-replicas 1 --set-env-vars \
  GEMINI_API_KEY=secretref:gemini GITHUB_TOKEN=secretref:github \
  WEBHOOK_SECRET=secretref:webhook API_TOKEN=secretref:api ALLOWED_REPOS="$REPO" AUTOFIX="${AUTOFIX:-false}"

URL="https://$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)"
gh api "repos/$REPO/hooks" -f name=web -F active=true -f 'events[]=workflow_run' \
  -f "config[url]=$URL/webhook" -f config[content_type]=json -f "config[secret]=$WEBHOOK_SECRET" >/dev/null
echo "Endpoint: $URL"
echo "API token (keep private): $API_TOKEN"
