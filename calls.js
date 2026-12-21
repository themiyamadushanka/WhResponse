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
  return {incoming, answer, end:button(/^(hang up|end (voice |audio )?call|leave call)$/i)};
}

export async function monitorCalls(page, {selectors, report, speech, interval=500}) {
  const {incoming, answer, end} = controls(page, selectors);
  const waiting = 'Waiting for incoming voice calls';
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
      if (attempted || await end.count()) continue;
      if (await answer.count() !== 1) {
        report('Incoming call detected, waiting for a unique answer button');
        continue;
      }
      report('Answering incoming call');
      await answer.click({timeout:2000});
      attempted = true;
      await end.first().waitFor({state:'visible', timeout:15000});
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
          misses = await end.count() ? 0 : misses + 1;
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
