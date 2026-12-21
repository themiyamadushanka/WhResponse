# WhResponse · Node.js SDK preview

[SDK guide](docs/sdk.md) · [Voice bot example](examples/basic.mjs) · [Custom QR example](examples/custom-qr.mjs) · [Standalone app](#standalone-app)

WhResponse answers WhatsApp Web voice calls on a Linux host. It can play a greeting, transcribe callers with Azure Speech and speak AI replies in Sinhala or English. Hospital booking is an [optional demo](extras/hospital/README.md).

Use a dedicated test account and consenting callers. WhatsApp Web calling must be available to your account and browser. Keep the dashboard private. Call transcripts may appear in logs and provider requests.

## Link WhatsApp in a new project

Use Linux, Git and Node.js 22 or later. Install the preview directly from GitHub. You can test linking without API keys.

```bash
mkdir my-agent && cd my-agent
npm init -y
npm install git+https://github.com/themiyamadushanka/WhResponse.git#feature/sdk-v2
npx playwright install --with-deps chromium
printf '\n.env\nprofile/\nnode_modules/\n' >> .gitignore
npx whresponse init
npx whresponse start
```

On your phone, open **WhatsApp → Linked devices → Link a device** and scan the terminal QR. Wait for **WhatsApp linked**. Press **Ctrl+C** to stop. Restart from the same directory to reuse the saved session in `profile/`.

| Where to scan | Setup |
| --- | --- |
| Terminal | The default CLI mode prints a QR in an interactive terminal. |
| Private dashboard | Set `QR_MODE=web` and a strong `QR_PASSWORD` in `.env`. Restart, open [localhost](http://127.0.0.1:10000) and sign in as `admin`. For a VPS, use [SSH forwarding](docs/sdk.md#embed-in-javascript-or-typescript). |
| Your own app | Use `qr: 'custom'` and display the PNG from the [`qr` event](examples/custom-qr.mjs) in an authenticated view. |

**Keep QR images, credentials and the browser profile private.** Run only one bot per Linux audio session. Use a separate test environment if your production bot is already running.

## Answer a call with AI

On Debian or Ubuntu, install the audio tools with `sudo apt-get install -y pulseaudio pulseaudio-utils`. In the generated `.env`, fill in your Azure Speech key and region, Azure OpenAI endpoint, API key and deployment name. Azure usage may incur charges.

**CLI** — Set `AUTO_ANSWER=1`, customize `GREETING_TEXT` and `AI_INSTRUCTIONS`, then run `npx whresponse start`. The default `AUTO_ANSWER=0` keeps the CLI in login-only mode.

**JavaScript** — To control the bot from your own code, stop the CLI and save this example as `bot.mjs`. This example enables automatic pickup directly in code.

```js
import { WhResponse } from 'whresponse';

const bot = new WhResponse({
  qr: 'terminal',
  languages: ['en-US', 'si-LK'],
  autoAnswer: true,
  greeting: 'Hello, this is an AI assistant. This call will be transcribed. How can I help?',
  instructions: 'Keep answers short and friendly.',
  speech: {
    provider: 'azure',
    key: process.env.AZURE_SPEECH_KEY,
    region: process.env.AZURE_SPEECH_REGION,
  },
  ai: {
    provider: 'azure',
    endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    key: process.env.AZURE_OPENAI_API_KEY,
    model: process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-5-mini',
  },
});
bot.on('connected', () => console.log('WhatsApp linked'));
bot.on('callEnded', () => console.log('Call ended'));
bot.on('error', error => console.error(error.message));
process.once('SIGINT', () => void bot.stop());
process.once('SIGTERM', () => void bot.stop());
await bot.start();
```

Run `node --env-file=.env bot.mjs` and place a test call from another phone. Try “Continue in English” or “සිංහලෙන් කතා කරමු” to change languages during the call.

See the [SDK guide](docs/sdk.md) for manual pickup, transcript events, custom AI replies and TypeScript support.

## Standalone app

The remaining instructions apply to a clone of the WhResponse repository. Run these commands from the repository root.

On a configured Linux computer run `npm start` for the bilingual AI assistant or `npm run hospital` for the booking demo. Only hospital mode loads the appointments page and booking API. Both commands start the bot and dashboard together. Stop the current mode with **Ctrl+C** before switching.

For a VPS, run **one** command on your own computer. Replace USER and HOST with your SSH login. Add `-i "path/to/key.pem"` after `ssh` if needed.

```bash
ssh -t -o ExitOnForwardFailure=yes -L 127.0.0.1:10000:127.0.0.1:10000 USER@HOST "cd ~/WhResponse && npm start"
```

For appointments replace `npm start` with `npm run hospital`. Keep this terminal open and follow the printed [dashboard link](http://127.0.0.1:10000). Sign in as **admin** using your dashboard password. Scan once from WhatsApp → Linked devices → Link a device. After linking, expand or collapse the live conversation below the connection status.

The private launcher listens on localhost. Do not open port 10000 to the internet. If you change PORT, change both port numbers in the SSH command. Linux desktop sessions try to open the page automatically. A remote SSH shell prints the link for your local browser.

### Windows auto-open

Save [connect.ps1](scripts/connect.ps1) on your Windows computer. Once your VPS .env is ready, run this in PowerShell from the folder containing the script. It opens the dashboard after startup. Use `-Mode hospital` for appointments. Omit `-KeyFile` if SSH already knows your key.

```powershell
.\connect.ps1 -Server USER@HOST -KeyFile "$HOME\Downloads\your-key.pem" -Mode main
```

## Install or update

Use Node.js 22 and a non-root Linux account. On a new Ubuntu VPS, clone the project and install the system packages once.

```bash
git clone https://github.com/themiyamadushanka/WhResponse.git ~/WhResponse
sudo apt update
sudo apt install -y pulseaudio pulseaudio-utils ffmpeg xvfb
```

For both new and existing installations run these commands from the same Linux account. Your existing profile, saved settings and demo bookings stay in place.

```bash
cd ~/WhResponse
git pull --ff-only origin main
npm install
npx playwright install --with-deps chromium
```

## Configure once

For Render, Railway or Heroku see [Docker hosting and custom greetings](docs/hosting.md).


```bash
cd ~/WhResponse
test -e .env || install -m 600 .env.example .env
nano .env
```

Set `QR_PASSWORD` to a long private password. Leave the Azure entries empty to reuse saved settings. On a new account enter your Speech key and matching region, Azure OpenAI resource endpoint, API key and deployment name. Wrap values containing spaces or # in quotes. Save with Ctrl+O, Enter, Ctrl+X. Never share or commit this file. Exported values take priority over .env. Restart to apply edits.

You can also skip .env and use interactive prompts. `npm run setup-ai` and `npm run setup-gemini` validate credentials with short requests that may incur charges. `npm run greet -- --save-key` saves Speech settings after a successful greeting.

| Command | Mode |
| --- | --- |
| `npm start` or `npm run main` | General bilingual Azure assistant |
| `npm run hospital` | Bilingual appointment assistant |
| `npm run ai` | Azure assistant with configured speech language |
| `npm run gemini` | Bilingual Gemini with Azure fallback |
| `npm run greet` | Greeting and transcription |
| `npm run manual` | Previous selector-based desktop launcher |
| `npm test` | Local checks |

## Repository guide

| Path | What to change |
| --- | --- |
| [cloud.js](cloud.js) | Server startup, authentication and routes |
| [src/](src/) | WhatsApp controls, speech, AI providers and dashboard |
| [extras/hospital/](extras/hospital/) | Demo doctors, availability, booking conversation and desk |
| [scripts/](scripts/) | Audio setup, credentials and launch commands |
| [tests/](tests/) | Call simulations and regression tests |
| [docs/operations.md](docs/operations.md) | Provider settings, Codespaces, manual selectors and troubleshooting |
