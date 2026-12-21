#!/usr/bin/env bash
set -eu
if [[ -z ${AZURE_OPENAI_ENDPOINT:-} ]]; then
  read -rp 'Azure OpenAI endpoint (https://RESOURCE.openai.azure.com): ' AZURE_OPENAI_ENDPOINT
fi
if [[ -z ${AZURE_OPENAI_API_KEY:-} ]]; then
  read -rsp 'Azure OpenAI key (hidden): ' AZURE_OPENAI_API_KEY
  echo
fi
export AZURE_OPENAI_ENDPOINT AZURE_OPENAI_API_KEY ENABLE_AI=1
exec bash start-greeting.sh "$@"
