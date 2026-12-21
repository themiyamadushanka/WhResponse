# Hosted voice assistant

Run one always-on Docker web service per WhatsApp account. Test with a dedicated number and consenting callers before relying on a provider. WhatsApp Web must offer calling to that account and browser. A working QR page alone does not prove that voice traffic can connect.

## Choose a host

| Host | Setup | Session after restart |
| --- | --- | --- |
| Render | Docker web service, always-on plan, persistent disk at `/data` | Reuses the disk while the WhatsApp link remains valid |
| Railway | Dockerfile service with sleeping disabled, generated HTTPS domain and volume at `/data` | Reuses the volume while the WhatsApp link remains valid |
| Heroku | Container web dyno, set `PUBLIC_URL` and `DATA_DIR=/tmp/whresponse` | Local storage is temporary. Expect to relink and lose demo records on replacement |

## Deploy

1. Connect your own copy of the repository or a repository you can access. Use the root Dockerfile. The default command starts both the website and calls. If your host requires a start command, use `npm run hosted`.
2. Set these variables privately in the host's settings. Keep keys out of build arguments, Git and screenshots. Use the host-provided PORT.
3. Mount the disk before first startup. The container runs as the node user (UID 1000). Grant that user write access to the mount. On Railway, check the volume ownership setting if startup reports permission denied. Never share a profile across replicas.
4. Use the provider's HTTPS domain with access controls. Avoid public HTTP. The health path is `/healthz` and indicates the web process is running. Keep WebSockets enabled for live text.
5. Open the link from the service logs, sign in as admin and scan the code in WhatsApp. Use another phone to test answering, hearing the greeting and getting a reply. Restart once to check that the session survives.

Required variables for the Azure assistant

```dotenv
QR_PASSWORD=
AZURE_SPEECH_REGION=eastasia
AZURE_SPEECH_KEY=
AZURE_OPENAI_ENDPOINT=
AZURE_OPENAI_API_KEY=
AZURE_OPENAI_DEPLOYMENT=gpt-5-mini
APP_MODE=main
```

Choose a unique dashboard password of at least 16 characters. Use your own Speech region and deployment. Use the Azure OpenAI resource URL without a deployment path. The server uses the Render or Railway domain when available. Otherwise set PUBLIC_URL to your HTTPS origin.

Change APP_MODE to hospital to load the appointment desk. Select greet for transcription only, or gemini with GEMINI_API_KEY for Gemini plus Azure fallback. Changing variables requires a restart.

## Personalize

For the main assistant, for example

```dotenv
SPEECH_LANGUAGE=en-US
GREETING_TEXT="Hi, this is the automated assistant at Blue Bay. This call is transcribed. How can I help?"
AI_INSTRUCTIONS="Blue Bay is open weekdays from nine to five. Keep answers short and friendly."
```

Use Sinhala greeting text with si-LK. The main assistant answers questions and cannot reserve appointments. Hospital mode has separate HOSPITAL_GREETING_EN and HOSPITAL_GREETING_SI settings and its own booking rules. Never put secrets in prompts.

Hosted mode stores the sensitive browser session in `/data/profile` and demo appointments in `/data/bookings`. Keep the volume private. Hosting secrets stay in provider settings. Unlink the device from WhatsApp before deleting the service.

## Local Docker check

Use a private .env with all required values and PORT=10000. Pass it at runtime only. Docker env files treat quote marks differently from Node, so omit surrounding quotes for this command.

```bash
docker build -t whresponse .
docker run --rm --env-file .env -e PUBLIC_URL= -v whresponse-data:/data -p 127.0.0.1:10000:10000 whresponse
```

Open http://127.0.0.1:10000 locally. To switch to the booking demo, add `-e APP_MODE=hospital` before the image name.
