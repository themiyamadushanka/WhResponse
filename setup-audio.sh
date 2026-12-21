#!/usr/bin/env bash
set -euo pipefail
pulseaudio --start

has_device() {
  pactl list short "$1" | awk -v name="$2" '$2 == name {found=1} END {exit !found}'
}

has_device sinks wa_out || pactl load-module module-null-sink sink_name=wa_out
has_device sinks wa_mic || pactl load-module module-null-sink sink_name=wa_mic
# Chromium excludes sink monitors from its list of microphone inputs.
has_device sources wa_input || pactl load-module module-remap-source \
  master=wa_mic.monitor source_name=wa_input source_properties=device.description=WhResponse_Microphone
export PULSE_SINK=wa_out PULSE_SOURCE=wa_input
exec "$@"
