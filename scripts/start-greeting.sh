#!/usr/bin/env bash
set -eu
# Existing Codespaces secrets take precedence over terminal prompts.
if [[ -z ${QR_PASSWORD:-} ]]; then
  read -rsp 'New private dashboard password: ' QR_PASSWORD
  echo
fi
: "${QR_PASSWORD:?Dashboard password required}"
export QR_PASSWORD
export SPEECH_SETTINGS_MODE=environment
if [[ ${1:-} == --save-key ]]; then
  read -rp "Speech region [${AZURE_SPEECH_REGION:-eastasia}]: " region
  AZURE_SPEECH_REGION=${region:-${AZURE_SPEECH_REGION:-eastasia}}
  unset AZURE_SPEECH_KEY
  export SPEECH_SETTINGS_MODE=save
elif [[ -z ${AZURE_SPEECH_KEY:-} && -f "$HOME/.config/whresponse/speech.json" ]]; then
  export SPEECH_SETTINGS_MODE=load
fi
if [[ $SPEECH_SETTINGS_MODE != load ]]; then
  AZURE_SPEECH_REGION=${AZURE_SPEECH_REGION:-eastasia}
  if [[ -z ${AZURE_SPEECH_KEY:-} ]]; then
    source scripts/read-key.sh
    read_key AZURE_SPEECH_KEY 'Azure Speech'
  fi
  : "${AZURE_SPEECH_KEY:?Key required}"
  export AZURE_SPEECH_REGION AZURE_SPEECH_KEY
fi
export AUTO_ANSWER=1 TRANSCRIBE=1 GREET=1 CHECK_MIC=1
exec node cloud.js
