# 1 GiB VPS experiment

Use Ubuntu Server x86-64 without a desktop. Keep external speech and LLM APIs. Do not run Ollama on this VM. Use one WhatsApp session only. Existing launch commands and profile storage are unchanged.

On a VM without swap, optionally create a 2 GiB swap file after checking free disk space (`free -h`, `df -h`, `swapon --show`). Use `sudo fallocate -l 2G /swapfile`, `sudo chmod 600 /swapfile`, `sudo mkswap /swapfile`, `sudo swapon /swapfile` only if the file does not already exist. Persist in fstab only after verifying it works. Swap is not a replacement for RAM.

Monitor `free -h`, `vmstat 1`, `ps -eo pid,rss,comm --sort=-rss | head -20` and `journalctl -k` for OOM events. Test QR login, reconnect, English and Sinhala calls, interruption, booking and at least 30 minutes idle. Compare peak memory and latency with main. Chromium process limits are hints, not guarantees. No live 1 GiB benchmark has been performed.
