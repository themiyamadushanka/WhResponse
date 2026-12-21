# 1 GiB VPS experiment

Use Ubuntu Server x86-64 without a desktop. Keep external speech and LLM APIs. Do not run Ollama on this VM. Use one WhatsApp session only. Existing launch commands and profile storage are unchanged.

On a VM without swap, optionally create a 2 GiB swap file after checking free disk space (`free -h`, `df -h`, `swapon --show`). Use `sudo fallocate -l 2G /swapfile`, `sudo chmod 600 /swapfile`, `sudo mkswap /swapfile`, `sudo swapon /swapfile` only if the file does not already exist. Persist in fstab only after verifying it works. Swap is not a replacement for RAM.

Monitor `free -h`, `vmstat 1`, `ps -eo pid,rss,comm --sort=-rss | head -20` and `journalctl -k` for OOM events. Test QR login, reconnect, English and Sinhala calls, interruption, booking and at least 30 minutes idle. Compare peak memory and latency with main. Chromium process limits are hints, not guarantees. No live 1 GiB benchmark has been performed.

## Automatic updates on Debian or Ubuntu with systemd

Only enable this on a machine where you trust everyone who can push to
`themiyamadushanka/WhResponse:low-memory-1gb`. A successful push runs code as
your Linux account, which can read its WhatsApp profile and credentials. Keep
your PEM on your PC. The VPS fetches public GitHub data over HTTPS without
a token. No inbound webhook or GitHub login is needed. If the repository
goes private, updates will stop until you configure a different access method.

Use the same non-root Linux user as your existing bot. Install Node 22,
npm, git, curl, iproute2, util-linux, Xvfb, PulseAudio and pulseaudio-utils.
From the low-memory checkout, run `npm ci` and
`npx playwright install --with-deps chromium` once. Configure .env as in the
README and set QR_PASSWORD. The installer reuses saved Speech and OpenAI
settings if present. Stop the foreground bot before enabling the service.

```bash
cd ~/WhResponse
bash deploy/install.sh hospital
systemctl --user status whresponse-update.timer --no-pager
journalctl --user -u whresponse-update -u whresponse -n 25 --no-pager
```

Use `main` instead of `hospital` for the general assistant on this same branch.
The installer enables lingering for the user so services can start at boot
and continue after SSH logout. It does not open a public port. Use your usual
SSH tunnel and open the local dashboard. Do not start a second npm instance.

The timer checks the branch every two minutes. It requires a successful
GitHub Actions push run for the exact revision. If CI is pending, the first
startup waits for a later check. A public API rate limit or unavailable GitHub
defers installation. The updater stages releases under
`~/.local/share/whresponse/auto/releases`, links the original profile and .env,
and checks for idle status before switching. A new call arriving in the brief
interval between that check and restart could still be interrupted.
If the bot fails its startup check within about 90 seconds, the previous
release is restored and that revision is skipped. This checks call monitoring
startup, not a real call. Initial installation has no previous release.

The working checkout stays in place. Update the installer itself manually
when needed. After changing .env, restart the service. If you change PORT or
QR_PASSWORD while the bot runs, restart before expecting idle checks to work.

```bash
systemctl --user restart whresponse
journalctl --user -u whresponse -f
readlink ~/.local/share/whresponse/auto/current
# Stop polling and any in-progress update before manual maintenance
systemctl --user disable --now whresponse-update.timer
systemctl --user stop whresponse-update.service
# Optional, stop the bot too
systemctl --user disable --now whresponse.service
```
