#!/bin/bash
set -eu
echo '[BOOT] Starting Xvfb and Node'
# Start audio independently so a slow audio daemon cannot block QR login.
export PULSE_SINK=wa_out PULSE_SOURCE=wa_mic.monitor
(timeout 25s bash setup-audio.sh true && echo '[AUDIO] Ready' || echo '[AUDIO] Setup failed or timed out') &
exec xvfb-run -a -e /dev/stderr node run.js
