#!/usr/bin/env bash
set -eu
# Existing Codespaces secrets take precedence over terminal prompts.
if [[ -z ${QR_PASSWORD:-} ]]; then
  read -rsp 'New private dashboard password: ' QR_PASSWORD
  echo
fi
if [[ -z ${AZURE_SPEECH_REGION:-} ]]; then
  read -rp 'Azure Speech region (for example eastus): ' AZURE_SPEECH_REGION
fi
if [[ -z ${AZURE_SPEECH_KEY:-} ]]; then
  read -rsp 'Azure Speech key (hidden): ' AZURE_SPEECH_KEY
  echo
fi
: "${QR_PASSWORD:?Dashboard password required}" "${AZURE_SPEECH_REGION:?Region required}" "${AZURE_SPEECH_KEY:?Key required}"
export QR_PASSWORD AZURE_SPEECH_REGION AZURE_SPEECH_KEY
export AUTO_ANSWER=1 TRANSCRIBE=1 GREET=1 CHECK_MIC=1
exec node cloud.js
