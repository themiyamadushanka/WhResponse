# WhResponse v0.0.1
Experimental WhatsApp Web call transcription. Optional Azure spoken greeting and caller transcription. Use consenting test callers; audio goes to Azure Speech. Live greeting and recognition require testing with your Azure account.

## Bilingual Gemini calls with Azure fallback

Use a dedicated test account with consenting callers. Run `npm install` after
updating. Keep your working Azure Speech and Azure OpenAI settings.
Run `npm run setup-gemini` to validate a Google AI Studio key with a short
text request and save it in `~/.config/whresponse/gemini.json` (plaintext,
owner-only). To replace the key, repeat setup. Alternatively set GEMINI_API_KEY
for the process. Start with `npm run gemini`. Use `npm run ai` to return to
the original Azure mode or `BILINGUAL=1 npm run ai` for bilingual Azure only.

The existing Azure greeting plays before the caller speaks. Azure Speech
continuously identifies si-LK or en-US between phrases. Short or mixed
phrases can be misidentified. An explicit request such as “Speak English”,
“Please switch to Sinhala” or “සිංහලෙන් කතා කරන්න” pins the reply language
for this call. Request another language to switch, or say “auto detect”
to resume matching the caller. Language and memory reset after hangup.

Gemini receives final caller text and recent turns. Gemini TTS receives the
reply. Avoid sensitive content, especially on the Google free tier. Azure
handles recognition, and can also receive text for fallback. Quotas and
charges apply. Defaults are GEMINI_MODEL=gemini-3.5-flash-lite,
GEMINI_TTS_MODEL=gemini-3.8-flash-lite-tts and GEMINI_VOICE=Kore.
The dashboard shows live recognition and completed Gemini replies.
A Gemini error or timeout (3 seconds for text, 4 seconds for voice) sends
that stage to Azure, then skips that Gemini stage for 60 seconds within the
call. These limits exclude Azure processing time. No extra ports are needed.

## Live AI calls on a VPS

Run `npm install` after updating. Stop the previous instance, then run
`npm run ai`. This enables automatic answering, the greeting, speech recognition
and spoken replies for all matching voice calls. Use consenting callers who
know the AI will process their speech. Keep the dashboard behind SSH or HTTPS
and use a fresh private password. Rotate any previously shared password.

The launcher prompts for the Azure OpenAI resource endpoint
(e.g. `https://RESOURCE.openai.azure.com`) and a hidden Azure OpenAI key.
It also accepts AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_API_KEY.
The default deployment name is gpt-5-mini. Override AZURE_OPENAI_DEPLOYMENT
if needed. The model must support streaming Chat Completions with minimal
reasoning effort. Azure OpenAI credentials are separate from Azure Speech.
Run `npm run setup-ai` once to save or replace Azure OpenAI settings.
Paste the key once, press Enter, and check the character count. An empty
paste repeats the prompt. A short billable test request must succeed before
the app saves the key, endpoint and deployment as plaintext in
`~/.config/whresponse/openai.json` (owner-only permissions). Your VPS user
and administrators can read this file. Run `npm run ai` to reuse it and
your separately saved Speech settings. Exported AZURE_OPENAI_API_KEY
overrides the saved configuration. Unset it before using the saved key.
To forget the saved OpenAI credentials, stop the app and remove that file.

Azure Speech streams caller audio for recognition. The authenticated dashboard
uses a read-only WebSocket at /live on the existing port. It shows partial
recognition and reply text as it arrives and clears both on hangup. Only
final caller phrases and up to six previous exchanges from the current call
go to Azure OpenAI via the v1 HTTPS streaming API. No Realtime deployment is
required. After the model finishes, Azure Speech synthesizes the complete
reply. Sinhala replies use conversational phrasing and a 4% faster pace.
Set REPLY_RATE to a percentage change from -30 to 30 (0 for normal speed).
REPLY_VOICE overrides the voice for answers only. New recognized speech
stops reply synthesis or playback and final phrases queue for the next turn.
Set BARGE_IN=0 if echoes trigger false interruptions. The greeting is unchanged. Terminal logs contain
both [USER] and [AI] text. Keep them private. Both services may charge for usage.

Use `npm run greet` to return to transcription only after the greeting.
On HTTP 401
check the OpenAI key and endpoint. On HTTP 404 check the deployment name.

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

## Demo hospital channeling

Stop the existing server and run `npm run hospital` with your saved Azure
OpenAI and Speech settings. The dashboard listens on VPS loopback in this
mode. Use an SSH tunnel such as `-L 10001:127.0.0.1:10000`, then sign in at
http://127.0.0.1:10001 and open **Doctor channeling**. The same password
protects /hospital and its schedule API. Use a fresh dashboard password.
The desk refreshes every five seconds. Only hospital mode accepts phone bookings.

Try “Is Dr Maya free tomorrow at nine in the morning?” or “හෙට උදේ නවයට
ඩොක්ටර් මායා ඉන්නවද?” Give a fictional first name, wait for the full
readback and say “Yes” or “ඔව්”. Say “No” before confirming to start over.
Try asking for the next day or changing the time. Each call can confirm one
reservation. There is no payment or cancellation of confirmed bookings.
Ten in the morning is already reserved for each fictional doctor.

The next 14 calendar days use Colombo local time. The schedule is shared
by the phone bot and the desk. The VPS user owns the local records under
~/.local/share/whresponse/demo. Restarting the server preserves bookings.
The application uses Azure for transcription, extracting booking fields and
voice playback. The server generates availability and confirmation from the
actual schedule. Use test calls and aliases only. Terminal output, the live
dashboard and provider requests may include caller names and speech. This
demo has no integration with a real hospital or clinical records.

The general assistant's Sinhala instructions are in assistant.js. Hospital
mode uses short bilingual responses in channel.js. Set REPLY_RATE=4 before
starting if the default hospital pace (+9 percent) sounds too fast.
