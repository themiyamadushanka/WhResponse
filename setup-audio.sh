#!/usr/bin/env bash
set -euo pipefail
pulseaudio --start
pactl list short sinks | grep -q 'wa_out' || pactl load-module module-null-sink sink_name=wa_out
pactl list short sinks | grep -q 'wa_mic' || pactl load-module module-null-sink sink_name=wa_mic
export PULSE_SINK=wa_out PULSE_SOURCE=wa_mic.monitor
exec "$@"
