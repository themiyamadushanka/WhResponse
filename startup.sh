#!/bin/bash
set -eu
echo '[BOOT] Starting Node directly (headless Chromium)'
export PULSE_SINK=wa_out PULSE_SOURCE=wa_mic.monitor
(timeout 25s bash setup-audio.sh true && echo '[AUDIO] Ready' || echo '[AUDIO] Setup failed or timed out') &
exec node run.js
