#!/usr/bin/env bash
set -eu
export USE_GEMINI=0
export GREETING_TEXT="ආයුබෝවන්! මේ ආදර්ශ රෝහලේ ස්වයංක්‍රීය සේවාව. කවුද හමුවෙන්න ඕනේ?"
export REPLY_RATE=${REPLY_RATE:-9}
exec bash scripts/start-ai.sh
