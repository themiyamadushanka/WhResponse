# Hospital booking demo

Stop the existing server and run `npm run hospital` with your saved Azure
OpenAI and Speech settings. The dashboard listens on VPS loopback in this
mode. Use an SSH tunnel such as `-L 10000:127.0.0.1:10000`, then sign in at
http://127.0.0.1:10000 and open **Appointments**. The same password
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

The general assistant's Sinhala instructions are in `src/assistant.js`. Hospital
mode uses short bilingual responses in `extras/hospital/booking.js`. Azure Sinhala greetings and replies run at −12% with short pauses. Set
`SINHALA_RATE=-18` in your private `.env` for slower speech. English retains
the hospital setting of +9%.

## Fast Sinhala speech

Set `TTS_BEARER_TOKEN` to the token for the configured Render service.
The bot prepares common questions at startup and predicts date and name
questions as the call progresses. These requests can consume Gemini quota.
The pool rotates available keys and observes provider cooldowns. Keys from
the same project may share limits.

In standard speech mode, for each reusable prompt, local audio takes priority. On a miss the bot waits
up to `SINHALA_WAIT_MS=2500` for 200 ms of Gemini audio or a complete short
clip. The timer starts when speech recognition returns the final transcript,
so generating the text uses part of this budget. Azure synthesis and playback
latency are additional. If Gemini takes longer it speaks the matching Azure reply once and keeps
the download running. Caller interruptions stop playback. Completed,
verified clips expire after 24 hours. The memory cache holds 2 MiB and
the disk cache under `~/.cache/whresponse/sinhala-v2` holds 64 MiB.
Two requests can run at once, with at most 100 pending or running jobs.
The queue lives in memory and restarts discard unfinished jobs.

Fixed public schedule prompts and greetings can reach Render. Patient
readbacks and booking references use Azure only in standard mode. Keep custom greetings
and any explicitly listed `TTS_CACHE_PHRASES` free of personal data.
General assistant replies use Azure with this pool unless explicitly listed.
Use `journalctl --user -u whresponse -f` to see provider and timing logs.

## Customize the demo

- [schedule.js](schedule.js) defines the doctors, hours and local reservation rules.
- [booking.js](booking.js) handles speech hints, doctor clarification, time preferences and final consent.
- [routes.js](routes.js) serves the [dashboard](dashboard.html) and schedule API.
- [index.js](index.js) supplies the bilingual welcome and dashboard link.

Try “Neeru Fernando”, “Yeah”, “From tomorrow”, then “I prefer Mori”. Confirming the doctor or morning preference only narrows the search. To save a reservation, choose an exact time, give a name and confirm the readback.

## Ask about available days

Try “ඩොක්ටර් මායා ඉන්න දවස් මොනවද?” The assistant checks the next
14 days in Colombo and offers up to three days with free slots. Say
“වෙන දවස් තියෙනවද?” for later dates, or choose a weekday, “හෙට” or
“දෙවෙනි එක”. Times are checked again when you choose a date.
Choosing a day does not make a reservation.

## How callers are understood

Every final caller turn goes to the model with this call’s history, selected
doctor, dates and times offered, pending booking and confirmation status.
The model selects an action. Schedule checks, consent and reservation writes
stay on the VPS. The speaker uses consistent wording for common replies.

Azure OpenAI is the default interpreter. For synthetic demo calls only,
`CLINIC_INTERPRETER=gemini` uses the Render service with `TTS_BEARER_TOKEN`.
This sends the entire conversation, including any names and appointment
details, to Render and Google for each turn. The intent endpoint does not
cache this data. If the service fails or takes over 1.8 seconds the same
turn goes to Azure OpenAI. Unless overridden, the speech mode follows this setting.

## Gemini speech for demo calls

With `CLINIC_SPEECH=gemini` (or an unset speech mode and
`CLINIC_INTERPRETER=gemini`) and a Render token, the bot sends short caller
audio clips, including the initial language choice, through Render to Google.
Use only with informed callers and synthetic data. Audio is processed in
memory. The app does not cache recordings. Logs may contain transcripts.
Sinhala readbacks including names and booking references also reach Google
but bypass both TTS caches. Public phrases still use the daily cache.

After about half a second of silence the bot submits the clip. Audio longer
than 15 seconds is split. Empty results, errors and a five-second timeout
trigger Azure recognition on the same clip. English mode uses Azure.
Gemini Sinhala TTS has its own five-second deadline starting after reply
generation. Set `CLINIC_SPEECH=azure` to restore the standard input and
voice policy. Restart the service after changing the file.

### Gemini Live in 1.2.0

For demo calls with consenting testers, set these in the VPS .env alongside
your existing Render TTS_BEARER_TOKEN and Azure fallback credentials.

```dotenv
CLINIC_INTERPRETER=gemini
CLINIC_SPEECH=gemini
CLINIC_LIVE=1
```

Hospital mode with Gemini speech defaults to Live. Set CLINIC_LIVE=0 and
restart when idle to revert to per-turn speech. The first language choice
lasts for the whole hospital call, including fallback. General mode is unchanged.

The VPS streams caller audio through the authenticated Render /v1/live
WebSocket to Google during the call. Live uses the first configured Render
key and GEMINI_LIVE_MODEL (default gemini-live-1). Use synthetic patient data.
Free tier inputs may be used for product improvement. Transcripts may appear
in VPS logs. Booking decisions remain on the VPS. Readbacks and farewells
use the existing local playback path to verify completion.

One instance serves one call at a time. The VPS stores nonsecret counters in
~/.local/share/whresponse/live-budget.json. Limits are four starts per rolling
minute, twenty per Pacific day including resume attempts, and a 52,000 token
guard when usage is reported. These local estimates cannot measure other
clients sharing a project. Provider limits still apply. Cold starts, rejected
sessions and timeouts fall back to the standard pipeline. Check the service
journal for [LIVE] Ready, voice-end-to-player-ms and fallback messages.
