#!/bin/bash
set -eu
export PULSE_SINK=wa_out PULSE_SOURCE=wa_mic.monitor
(timeout 25s bash setup-audio.sh true && echo '[AUDIO] Ready' || echo '[AUDIO] Setup failed') &
n=100
while [ -e "/tmp/.X$n-lock" ] || [ -e "/tmp/.X11-unix/X$n" ]; do n=$((n+1)); done
export DISPLAY=:$n
Xvfb "$DISPLAY" -screen 0 1280x1000x24 -nolisten tcp -ac &
pid=$!
for i in $(seq 1 100); do
 if [ -S "/tmp/.X11-unix/X$n" ]; then break; fi
 kill -0 "$pid" || exit 1
 sleep 0.1
done
test -S "/tmp/.X11-unix/X$n"
echo "[BOOT] Display ready $DISPLAY"
exec node run.js
