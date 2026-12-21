#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-hospital}
[[ "$mode" == main || "$mode" == hospital ]] || { echo 'Choose main or hospital'; exit 1; }
[[ $EUID != 0 ]] || { echo 'Run as your usual SSH user without sudo'; exit 1; }
for tool in git curl node npm systemctl loginctl flock pulseaudio pactl parec pacat Xvfb ss; do
  command -v "$tool" >/dev/null || { echo "Missing $tool"; exit 1; }
done
node -e 'if(parseInt(process.versions.node)<22)throw Error("Install Node.js 22 or newer")'
systemctl --user show-environment >/dev/null
port=$(node deploy/check.mjs config)
if ! systemctl --user is-active --quiet whresponse.service && [[ -n $(ss -H -ltn "sport = :$port") ]]; then
  echo "Port $port is busy. Stop the previous bot before installing."
  exit 1
fi
umask 077
chmod 600 .env
mkdir -p profile "$HOME/.config/systemd/user"
sudo loginctl enable-linger "$(id -un)"
units="$HOME/.config/systemd/user"
runtime="$(dirname "$(command -v node)"):$(dirname "$(command -v npm)"):/usr/local/bin:/usr/bin:/bin"
cat >"$units/whresponse.service" <<UNIT
[Unit]
Description=WhResponse voice assistant
[Service]
WorkingDirectory=%h/.local/share/whresponse/auto/current
Environment="PATH=$runtime"
Environment="XDG_RUNTIME_DIR=%t"
ExecStart=/usr/bin/env node scripts/launch.js $mode
Restart=always
RestartSec=15
TimeoutStopSec=20
UMask=0077
[Install]
WantedBy=default.target
UNIT
cat >"$units/whresponse-update.service" <<UNIT
[Unit]
Description=Check tested low-memory-1gb updates
[Service]
Type=oneshot
WorkingDirectory=$PWD
Environment="PATH=$runtime"
ExecStart=/bin/bash deploy/update.sh
TimeoutStartSec=20min
UMask=0077
UNIT
cat >"$units/whresponse-update.timer" <<'UNIT'
[Unit]
Description=Update WhResponse every two minutes
[Timer]
OnStartupSec=2min
OnUnitInactiveSec=2min
AccuracySec=10s
[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable whresponse.service
systemctl --user enable --now whresponse-update.timer
systemctl --user start whresponse-update.service
journalctl --user -u whresponse-update -n 5 --no-pager
