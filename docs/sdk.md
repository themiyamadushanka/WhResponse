# WhResponse SDK preview

Use a separate Linux host or user account for testing. One voice bot per Linux audio session is supported. Avoid sharing a running Chromium profile with another bot. This uses unofficial WhatsApp Web automation. Availability depends on the account and browser. Use consenting callers, protect session data, and disclose transcription and external AI processing.

## Install in a new project

Use Node.js 22 or newer and Git. The preview installs directly from the GitHub branch.

```bash
mkdir my-agent && cd my-agent
npm init -y
npm install git+https://github.com/themiyamadushanka/WhResponse.git#feature/sdk-v2
npx playwright install --with-deps chromium
printf '\n.env\nprofile/\nnode_modules/\n' >> .gitignore
npx whresponse init
npx whresponse start
```

The default CLI starts login only. Scan the terminal image using WhatsApp → Linked devices → Link a device. Keep the terminal private. Use web mode if your shell wraps the image or runs without a TTY. Restart in the same directory to reuse the profile. WhatsApp may require linking again after logout, expiration or revocation.

For voice calls on Debian or Ubuntu, install PulseAudio before starting the bot.

```bash
sudo apt-get install -y pulseaudio pulseaudio-utils
```

Set AUTO_ANSWER=1, the Speech key and region, greeting and Azure OpenAI settings in .env. Restart the CLI. Use a graphical session or xvfb-run -a npx whresponse start if calling is unavailable in headless mode. Install xvfb and xauth for xvfb-run. The existing VPS application still uses its own launcher and hospital configuration.

## Embed in JavaScript or TypeScript

Use an ES module such as bot.mjs. The library reads options directly. Use node --env-file=.env bot.mjs to supply credentials to your own script. See [the working example](../examples/basic.mjs) for voice configuration.

```js
import { WhResponse } from 'whresponse';

const bot = new WhResponse();
bot.on('connected', () => console.log('WhatsApp linked'));
bot.on('error', error => console.error(error.message));
process.once('SIGINT', () => void bot.stop());
await bot.start();
```

Register handlers before starting. Start resolves when the monitor is running. The connected event confirms the chat list is visible. Use bot.stop() to close the browser and dashboard without deleting the saved profile. TypeScript users can select Node types in tsconfig if legacy WebRTC ambient declarations conflict with DOM types.

| QR mode | Behavior |
| --- | --- |
| terminal | Default. Prints refreshed QR codes to a private interactive terminal. |
| web | Opens a loopback dashboard with Basic authentication. |
| custom | Emits PNG buffers on qr. Clear the previous image on qrCleared, connected, error and shutdown. See [custom integration](../examples/custom-qr.mjs). |

Only web mode listens on HTTP. Configure QR_MODE=web and a strong QR_PASSWORD in the CLI or use these library options.

```js
const bot = new WhResponse({
  qr: 'web',
  dashboard: { port: 10000, password: process.env.QR_PASSWORD },
});
bot.on('dashboard', url => console.log(url));
```

Sign in as admin at http://127.0.0.1:10000. On a remote machine, forward the port with ssh -L 10000:127.0.0.1:10000 USER@HOST. Never publish login codes, session files, transcripts or dashboard credentials.

## Voice events and custom logic

With speech configured, the SDK answers automatically unless autoAnswer is false. For manual pickup, register incomingCall before start. Its answer() requests pickup. Wait for call before speaking. For manual replies, omit ai and the automatic greeting to avoid overlapping playback.

```js
bot.on('incomingCall', incoming => incoming.answer());
bot.on('call', call => {
  call.speak('Welcome!', 'en-US').catch(error => {
    if (!call.signal.aborted) console.error(error.message);
  });
});
bot.on('transcript', ({ text, call }) => { /* final speech, call.signal cancels on hangup */ });
bot.on('response', ({ text }) => { /* assistant reply */ });
bot.on('callEnded', () => { /* clear your UI */ });
```

For custom AI, replace the ai option in the basic example with a function returning the text to speak. Speech synthesis and turn history remain managed by the SDK.

```js
async function ai({ text, language, messages, signal }) {
  const result = await fetch('http://127.0.0.1:9000/reply', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, language, messages }),
  });
  if (!result.ok) throw Error('Backend unavailable');
  return (await result.json()).reply;
}
```

Supported speech languages are en-US and si-LK. The first language sets the greeting voice. In bilingual mode explicit requests can change the conversation language. Azure AI options can include geminiKey for Gemini with Azure fallback. Disable automatic farewell hangup with autoHangup: false. The SDK web view includes the live conversation. Hospital bookings remain in the standalone application.
