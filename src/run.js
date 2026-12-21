import WhatsAppVoice from './whatsapp.js';
import { transcribe } from './audio.js';
import { keepListening } from './lifecycle.js';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
const selectors = JSON.parse(await readFile(process.argv[2] || 'selectors.json', 'utf8'));
for (const k of ['ready', 'incoming', 'answer', 'hangup'])
  if (!selectors[k]) throw Error('Missing verified selector: ' + k);
const key = process.env.AZURE_SPEECH_KEY,
  region = process.env.AZURE_SPEECH_REGION;
if (!key || !region) throw Error('Azure credentials required');
const client = new WhatsAppVoice();
let stopping = false,
  active;
const stop = () => {
  stopping = true;
  active?.abort();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
await client.connect();
const visible = (s) => client.page.locator(s).first().isVisible();
try {
  console.log('[LOGIN] Scan QR in browser');
  while (!stopping && !(await visible(selectors.ready))) await delay(500);
  if (!stopping) console.log('[CONNECTED] WhatsApp ready');
  while (!stopping) {
    if (!(await visible(selectors.incoming))) {
      await delay(500);
      continue;
    }
    console.log('[CALL] Incoming call');
    try {
      await client.page.locator(selectors.answer).first().click({ timeout: 5000 });
      await client.page
        .locator(selectors.hangup)
        .first()
        .waitFor({ state: 'visible', timeout: 15000 });
    } catch (e) {
      console.error('[CALL] Answer not confirmed:', e.message);
      await delay(1000);
      continue;
    }
    console.log('[CALL] Answered; listening');
    active = new AbortController();
    const controller = active;
    const listening = keepListening({
      signal: controller.signal,
      recognize: (signal) =>
        transcribe({
          key,
          region,
          language: process.env.SPEECH_LANGUAGE || 'si-LK',
          signal,
          onText: (t) => console.log('[USER]', t),
        }),
      onError: (e) => console.error('[STT] Retrying:', e.message),
    });
    try {
      let misses = 0;
      while (!stopping && misses < 3) {
        misses = (await visible(selectors.hangup)) ? 0 : misses + 1;
        await delay(500);
      }
    } finally {
      controller.abort();
      await listening;
      active = undefined;
    }
    if (!stopping) console.log('[CALL] Ended; waiting for next call');
  }
} finally {
  stop();
  await client.close();
}
