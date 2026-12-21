# WhResponse 1.0

WhResponse answers WhatsApp Web voice calls on a Linux host. It can play a greeting, transcribe callers with Azure Speech and speak AI replies in Sinhala or English. Hospital booking is an [optional demo](extras/hospital/README.md).

Use a dedicated test account and consenting callers. WhatsApp Web calling must be available to your account and browser. Keep the dashboard private. Call transcripts may appear in logs and provider requests.

## Update an existing VPS

Stop the running bot with **Ctrl+C** in its terminal. Run these commands as the same Linux user to keep your browser profile and saved settings.

```bash
cd ~/WhResponse
git pull --ff-only origin main
npm install
npm test
```

Start **one** mode from the table. The dashboard uses port 10000 by default.

| Command | Mode |
| --- | --- |
| `npm run greet` | Greeting and transcription |
| `npm run ai` | Azure voice assistant |
| `BILINGUAL=1 npm run ai` | Azure assistant with Sinhala and English switching |
| `npm run gemini` | Bilingual Gemini with Azure fallback |
| `npm run hospital` | Bilingual Azure assistant with a demo appointment desk |

## First installation on Ubuntu

Use Node.js 22 and a non-root account. From the cloned repository, run each step separately.

```bash
sudo apt update
sudo apt install -y pulseaudio pulseaudio-utils ffmpeg xvfb
npm install
npx playwright install --with-deps chromium
npm test
```

1. Run `npm run greet -- --save-key`. Set a dashboard password, then enter your Azure Speech region and key. Wait for the saved-key message and stop with **Ctrl+C**.
2. For AI replies, run `npm run setup-ai` with your Azure OpenAI endpoint, deployment and key. This sends a short billable request. For Gemini, also run `npm run setup-gemini`.
3. Start one mode. Enter credentials only at the terminal prompts. Settings live under `~/.config/whresponse/` in owner-only plaintext files.
4. In a second terminal on your computer, replace USER and HOST and keep the tunnel open.

```bash
ssh -N -L 10001:127.0.0.1:10000 USER@HOST
```

Open [the private dashboard](http://127.0.0.1:10001) and sign in as `admin` with the dashboard password. Scan the QR from WhatsApp → Linked devices if prompted. Keep inbound port 10000 closed in the VPS firewall. Hospital mode binds to loopback. Other modes listen on all interfaces.

## Repository guide

| Path | What to change |
| --- | --- |
| [cloud.js](cloud.js) | Server startup, authentication and routes |
| [src/](src/) | WhatsApp controls, speech, AI providers and dashboard |
| [extras/hospital/](extras/hospital/) | Demo doctors, availability, booking conversation and desk |
| [scripts/](scripts/) | Audio setup, credentials and launch commands |
| [tests/](tests/) | Call simulations and regression tests |
| [docs/operations.md](docs/operations.md) | Provider settings, Codespaces, manual selectors and troubleshooting |

The npm commands and `node cloud.js` still work from the repository root. Direct shell helpers moved under `scripts/`. For example, use `bash scripts/setup-audio.sh true`. The legacy `npm start` requires custom selectors and a graphical session.
