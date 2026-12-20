# WhResponse v0.0.1
Experimental WhatsApp Web call transcription. No TTS, RAG or automatic hangup. Use consenting test callers; audio goes to Azure Speech. Real calls are unverified.

## Ubuntu VPS setup
Use Node.js 20+, non-root user, and a private graphical desktop or SSH X forwarding.
```bash
git clone https://github.com/themiyamadushanka/WhResponse.git
cd WhResponse
sudo apt update
sudo apt install -y pulseaudio pulseaudio-utils ffmpeg xvfb
npm install
npx playwright install --with-deps chromium
npm test
bash setup-audio.sh npm run probe
```
Scan QR in Chromium. Call from another phone and enter `inspect` to identify actual controls. If calls do not appear, stop: browser calling is unsupported in this environment. Verify audio routing with `pactl list short sink-inputs`. Copy `selectors.example.json` to `selectors.json` and fill verified CSS selectors; hangup must remain visible throughout an active call. Close probe before starting.
```bash
export AZURE_SPEECH_KEY='your-key'
export AZURE_SPEECH_REGION='your-region'
export SPEECH_LANGUAGE=si-LK
bash setup-audio.sh npm start
```
Use en-US for English. Final recognized phrases print as `[USER] ...`. Recognition retries on errors and never clicks hangup. Call end is inferred from three consecutive missing hangup-control checks. Ctrl+C shuts down the application. No automatic language switching or transcript files. Browser profile and credentials must remain private. Tests are simulated lifecycle tests, not live WhatsApp tests.
