# Hospital booking demo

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

The general assistant's Sinhala instructions are in `src/assistant.js`. Hospital
mode uses short bilingual responses in `extras/hospital/booking.js`. Set REPLY_RATE=4 before
starting if the default hospital pace (+9 percent) sounds too fast.

## Customize the demo

- [schedule.js](schedule.js) defines the doctors, hours and local reservation rules.
- [booking.js](booking.js) handles speech hints, doctor clarification, time preferences and final consent.
- [routes.js](routes.js) serves the [dashboard](dashboard.html) and schedule API.
- [index.js](index.js) supplies the bilingual welcome and dashboard link.

Try “Neeru Fernando”, “Yeah”, “From tomorrow”, then “I prefer Mori”. Confirming the doctor or morning preference only narrows the search. To save a reservation, choose an exact time, give a name and confirm the readback.
