#!/usr/bin/env bash
set -eu
source ./read-key.sh
export LOAD_SAVED_AI=0
if [[ ${1:-} == --setup-ai ]]; then
  echo 'This checks Azure OpenAI with a short billable test and saves valid settings locally.'
  read -rp 'Azure OpenAI endpoint (https://RESOURCE.openai.azure.com): ' AZURE_OPENAI_ENDPOINT
  read -rp 'Deployment [gpt-5-mini]: ' deployment
  export AZURE_OPENAI_DEPLOYMENT=${deployment:-gpt-5-mini}
  read_key AZURE_OPENAI_API_KEY 'Azure OpenAI'
  export AZURE_OPENAI_ENDPOINT AZURE_OPENAI_API_KEY
  exec node setup-ai.js
fi

if [[ -z ${AZURE_OPENAI_API_KEY:-} && -f "$HOME/.config/whresponse/openai.json" ]]; then
  export LOAD_SAVED_AI=1
  echo 'Using saved Azure OpenAI settings.'
else
  if [[ -z ${AZURE_OPENAI_ENDPOINT:-} ]]; then
    read -rp 'Azure OpenAI endpoint (https://RESOURCE.openai.azure.com): ' AZURE_OPENAI_ENDPOINT
  fi
  if [[ -z ${AZURE_OPENAI_API_KEY:-} ]]; then
    read_key AZURE_OPENAI_API_KEY 'Azure OpenAI'
  fi
  export AZURE_OPENAI_ENDPOINT AZURE_OPENAI_API_KEY
fi
export ENABLE_AI=1
exec bash start-greeting.sh "$@"
