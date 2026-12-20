# WhResponse v0.0.1
Experimental WhatsApp Web call transcription for consenting test callers. No TTS, RAG, automatic hangup or transcript files. Audio is sent to Azure Speech. Real browser calling support is unverified.

## Ubuntu VPS
Use Node.js 20+ and a private graphical desktop or SSH X forwarding, as a non-root user.
```bash
sudo apt update
sudo apt install -y pulseaudio pulseaudio-utils ffmpeg xvfb
npm install
npx playwright install --with-deps chromium
bash setup-audio.sh npm run probe
```
Scan QR in Chromium. Call from another phone and enter `inspect` to identify actual controls. If calls do not appear, stop: this approach is unsupported in that browser. Verify audio routing with `pactl list short sink-inputs`. Create `selectors.json` from `selectors.example.json` using verified CSS selectors; hangup must remain visible throughout an active call.
```bash
export AZURE_SPEECH_KEY='your-key'
export AZURE_SPEECH_REGION='your-region'
export SPEECH_LANGUAGE=si-LK
bash setup-audio.sh npm start
```
Use en-US for English. Each final recognized phrase prints as `[USER] ...`. Silence and recognition errors do not trigger hangup; recognition retries until the call UI disappears. Ctrl+C shuts down the application. No automatic language switching. Use a dedicated test account and obtain caller consent before enabling transcription. Do not commit credentials, browser profiles or screenshots.
