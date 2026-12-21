# WhResponse v0.0.1
Experimental WhatsApp Web call transcription. Optional Azure spoken greeting and caller transcription. Use consenting test callers; audio goes to Azure Speech. Live greeting and recognition require testing with your Azure account.

## Answer, greet and transcribe in Codespaces

After installing the dependencies below, stop any previous cloud.js process
and run `npm run greet`. This starts the cloud dashboard on port 10000 by
default. Keep the port private. Use a fresh QR_PASSWORD
and AZURE_SPEECH_KEY via Codespaces secrets or the terminal prompts.
The launcher defaults to East Asia (eastasia). Set AZURE_SPEECH_REGION to override it. Azure usage may incur charges.

The launcher enables AUTO_ANSWER, CHECK_MIC, TRANSCRIBE and GREET.
It answers every matching voice call. Use only consenting test callers.
Azure synthesizes one greeting at startup. If preparation fails, the monitor
does not start. After each answer the greeting plays through wa_input.
Wait until it finishes before speaking. Audio from wa_out.monitor then goes
to Azure and final phrases appear in terminal logs as `[USER] ...`.
The app does not create transcript files. Keep terminal output private.

Defaults are SPEECH_LANGUAGE=si-LK and GREETING_VOICE=si-LK-ThiliniNeural.
The default greeting is “සුබ උදෑසනක්! ඔබට සහාය වන්නේ කෙසේද?”
Set GREETING_TEXT to customize the message. For English, run
`SPEECH_LANGUAGE=en-US npm run greet`. Restart to change the cached greeting.
To test routing on an idle isolated audio server, run
`TEST_PULSE=1 bash setup-audio.sh node greeting.test.js`.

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

## Cloud auto-answer

Set a private QR_PASSWORD and keep port 10000 private. Run
`AUTO_ANSWER=1 node cloud.js` and link WhatsApp if needed. Without this flag
the server stays in inspection mode. The monitor answers any matching caller.
Use a dedicated test account with consenting callers. The virtual mic is silent unless greeting playback is enabled.

The default English UI matcher looks for a voice or audio call label,
Decline or Reject, and one Accept or Answer button in the same prompt.
It confirms connection via a visible end-call control. Hidden controls can
cause early call-end detection. Check /inspect while ringing if detection
fails. If needed, provide CALL_SELECTORS as a JSON string with verified CSS
selectors for incoming, answer and hangup. These replace the default checks.
WhatsApp Web calling availability varies. Waiting means the monitor is polling,
and does not confirm login or call support.

To send audio to Azure and log transcripts, also set TRANSCRIBE=1,
AZURE_SPEECH_KEY and AZURE_SPEECH_REGION. SPEECH_LANGUAGE defaults to si-LK.
Run simulated browser tests with `TEST_CHROMIUM=/usr/bin/chromium npm test`.

For call troubleshooting use CHECK_MIC=1 with AUTO_ANSWER=1. Chromium briefly
opens its default microphone at startup and stops the tracks immediately.
A live track confirms local input availability only. Compare [BEFORE] and
[CHECK] for visible dialog counts and English keyword hints. These are
diagnostic clues and may include unrelated dialogs.

The audio setup exposes wa_mic.monitor as a microphone named wa_input
because Chromium can omit monitor devices. Remote audio still uses wa_out.
To test the real virtual microphone on Linux with a local Chromium binary,
run `TEST_PULSE=1 TEST_CHROMIUM=/usr/bin/chromium bash setup-audio.sh node calls.test.js`.
The test serves a local fixture and does not contact WhatsApp.

### Remember the Azure Speech key on a Linux VPS

Run `npm run greet -- --save-key` to enter or replace your region and hidden
key. A successful greeting request saves the pair as plaintext in
`~/.config/whresponse/speech.json` (directory 700, file 600). Administrators
and processes running as your user can read it. A failed Azure request
leaves any previous pair intact. The dashboard password is separate.

Run `npm run greet` to reuse the pair. An exported AZURE_SPEECH_KEY overrides
it, so use `unset AZURE_SPEECH_KEY` to clear a stale shell value.
To forget it, stop the app and run `rm ~/.config/whresponse/speech.json`.
