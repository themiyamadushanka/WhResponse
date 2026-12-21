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
  page.on('popup',()=>console.log('[CHECK] Browser popup opened'));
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
      await page.bringToFront();
      const target = await answer.evaluate(el => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {
          native: el.matches('button,input[type=button]'),
          disabled: !!el.closest(':disabled,[aria-disabled="true"],[inert]'),
          covered: !el.contains(hit),
          modal: !!document.querySelector('dialog[open],[aria-modal=true]')
        };
      }, undefined, {timeout:1500});
      console.log('[INPUT]',JSON.stringify(target));
      if (target.disabled || target.covered) {
        report('Answer disabled or covered, waiting for prompt');
        continue;
      }
      // Native controls support keyboard activation even during animation.
      // For custom controls use Playwright's checked pointer input.
      if (target.native) await answer.press('Enter',{timeout:1500});
      else await answer.click({timeout:3000});
      attempted = true;
      report('Answer input sent, checking for active call');
      let diagnosticAt = Date.now()+1500;
      const deadline = Date.now()+15000;
      let gone = false;
      while (!page.isClosed() && !await activeCall()) {
        const ringing = await incoming.count() > 0;
        if (Date.now() >= diagnosticAt) {
          diagnosticAt = Infinity;
          const state = await page.evaluate(() => ({
            dialogs: document.querySelectorAll('[role=dialog],dialog[open]').length,
            playing: [...document.querySelectorAll('audio,video')].some(m=>!m.paused && !!m.srcObject),
            microphoneWarning: /microphone.*(permission|blocked|access)|allow.*microphone/i.test(
              [...document.querySelectorAll('[role=dialog],[role=alert]')].map(el=>el.innerText).join(' '))
          }));
          console.log('[CHECK]',JSON.stringify({...state,ringing,windows:page.context().pages().length}));
        }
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
