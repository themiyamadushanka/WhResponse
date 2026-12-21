import {setTimeout as delay} from 'node:timers/promises';
import {keepListening} from './lifecycle.js';
import {transcribe} from './audio.js';

function controls(page, selectors) {
  if (selectors) {
    const visible = key => page.locator(selectors[key]).filter({visible:true});
    return {incoming:visible('incoming'), answer:visible('answer'), end:visible('hangup')};
  }
  const button = name => page.getByRole('button', {name}).filter({visible:true});
  const decline = button(/^(decline|reject)( (voice |audio )?call)?$/i);
  const voice = page.getByText(/^(incoming )?(voice|audio) call$/i).filter({visible:true});
  const incoming = voice.or(button(/^(accept|answer) (voice|audio) call$/i));
  // Only allow a generic Accept within the same call prompt as Decline.
  const containers = page.locator('div,section,[role=dialog]');
  const group = containers
    .filter({has:decline}).filter({has:incoming});
  const prompt = group.filter({hasNot:group}).filter({hasNotText:/video call/i});
  const answer = prompt.getByRole('button', {name:/^(accept|answer)( (voice |audio )?call)?$/i})
    .filter({visible:true});
  return {incoming, answer, end:button(/^(hang ?up( call)?|end (voice |audio )?call|leave call)$/i)};
}

export async function monitorCalls(page, {selectors, report, speech, interval=500}) {
  const {incoming, answer, end} = controls(page, selectors);
  const waiting = 'Waiting for incoming voice calls';
  // WhatsApp can move the active call into a separate browser window.
  async function activeCall() {
    if (await end.count()) return true;
    for (const popup of page.context().pages()) {
      if (popup === page || !popup.url().startsWith('https://web.whatsapp.com/')) continue;
      if (await controls(popup,selectors).end.count()) return true;
    }
    return false;
  }
  let attempted = false;
  report(waiting);
  while (!page.isClosed()) {
    await delay(interval);
    if (page.isClosed()) break;
    try {
      if (!await incoming.count()) {
        attempted = false;
        report(waiting);
        continue;
      }
      if (attempted || await activeCall()) continue;
      if (await answer.count() !== 1) {
        report('Incoming call detected, waiting for a unique answer button');
        continue;
      }
      report('Answering incoming call');
      // Activate the matched element directly so a moving prompt cannot
      // place Decline under the pointer between lookup and mouse-up.
      const clicked = await answer.evaluate(el => {
        if (!el.isConnected || el.closest(':disabled,[aria-disabled="true"],[inert]')) return false;
        el.click();
        return true;
      }, undefined, {timeout:2000});
      if (!clicked) {
        report('Answer button unavailable, waiting for it to become enabled');
        continue;
      }
      attempted = true;
      report('Answer activated, checking for active call');
      const deadline = Date.now()+15000;
      let gone = false;
      while (!page.isClosed() && !await activeCall()) {
        const ringing = await incoming.count() > 0;
        if (!ringing) gone = true;
        if (gone && ringing) {
          attempted = false;
          break;
        }
        if (Date.now() >= deadline) {
          report('Answer unconfirmed, no visible hangup control');
          break;
        }
        await delay(interval);
      }
      if (!attempted || page.isClosed() || !await activeCall()) continue;
      report(speech ? 'Connected, starting transcription' : 'Connected, transcription off');
      const controller = new AbortController();
      const listening = speech && keepListening({
        signal:controller.signal,
        recognize:signal => transcribe({...speech,signal,onText:text=>console.log('[USER]',text)}),
        onError:error => console.error('[STT] Retrying',error.message)
      });
      try {
        let misses = 0;
        while (!page.isClosed() && misses < 3) {
          await delay(interval);
          misses = await activeCall() ? 0 : misses + 1;
        }
      } finally {
        controller.abort();
        await listening;
      }
      report('Call ended');
      attempted = false;
      report(waiting);
    } catch (error) {
      if (!page.isClosed()) report('Call monitoring error - '+error.message.split('\n')[0]);
    }
  }
  report('Browser closed');
}
