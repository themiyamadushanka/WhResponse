import { callState, checkMicrophone } from './diagnostics.js';
import { setTimeout as delay } from 'node:timers/promises';
import { handleSpeech } from './greeting.js';

function controls(page, selectors) {
  if (selectors) {
    const visible = (key) => page.locator(selectors[key]).filter({ visible: true });
    return { incoming: visible('incoming'), answer: visible('answer'), end: visible('hangup') };
  }
  const button = (name) => page.getByRole('button', { name }).filter({ visible: true });
  const decline = button(/^(decline|reject)( (voice |audio )?call)?$/i);
  const voice = page.getByText(/^(incoming )?(voice|audio) call$/i).filter({ visible: true });
  const incoming = voice.or(button(/^(accept|answer) (voice|audio) call$/i));
  // Only allow a generic Accept within the same call prompt as Decline.
  const containers = page.locator('div,section,[role=dialog]');
  const group = containers.filter({ has: decline }).filter({ has: incoming });
  const prompt = group.filter({ hasNot: group }).filter({ hasNotText: /video call/i });
  const answer = prompt
    .getByRole('button', { name: /^(accept|answer)( (voice |audio )?call)?$/i })
    .filter({ visible: true });
  return {
    incoming,
    answer,
    end: button(/^(hang ?up( call)?|end (voice |audio )?call|leave call)$/i),
  };
}

// Wake immediately for new call UI. A periodic full check also covers
// CSS-only visibility changes and unexpected WhatsApp markup.
function waitForPrompt() {
  return new Promise((resolve) => {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (
          record.type === 'attributes' &&
          /answer|accept|decline|voice call/i.test(record.target.ariaLabel || '')
        )
          return finish();
        for (const node of record.addedNodes) {
          if (
            node.nodeType === 1 &&
            (node.matches('button,[role=button],[role=dialog]') ||
              node.querySelector('button,[role=button],[role=dialog]'))
          )
            return finish();
          if (node.nodeType === 3 && /voice call|audio call/i.test(node.data)) return finish();
        }
      }
    });
    function finish() {
      observer.disconnect();
      clearTimeout(timer);
      resolve();
    }
    const timer = setTimeout(finish, 300);
    observer.observe(document, { subtree: true, childList: true, attributeFilter: ['aria-label'] });
  });
}

export async function monitorCalls(
  page,
  { selectors, report, speech, greeting, ai, emit, interval = 500 },
) {
  const { incoming, answer, end } = controls(page, selectors);
  const waiting = 'Waiting for incoming voice calls';
  // WhatsApp can move the active call into a separate browser window.
  async function activeCall() {
    if (await end.count()) return true;
    for (const popup of page.context().pages()) {
      if (popup === page || !popup.url().startsWith('https://web.whatsapp.com/')) continue;
      if (await controls(popup, selectors).end.count()) return true;
    }
    return false;
  }
  if (process.env.CHECK_MIC === '1') {
    console.log('[MIC]', await page.evaluate(checkMicrophone));
  }
  let attempted = false;
  let detectedAt;
  page.on('popup', () => console.log('[CHECK] Browser popup opened'));
  report(waiting);
  while (!page.isClosed()) {
    if (detectedAt || interval < 225 || selectors)
      await delay(Math.min(interval, detectedAt && !attempted ? 25 : 150));
    if (page.isClosed()) break;
    try {
      if (!(await incoming.count())) {
        detectedAt = undefined;
        attempted = false;
        report(waiting);
        if (interval >= 225 && !selectors) await page.evaluate(waitForPrompt);
        continue;
      }
      detectedAt ??= performance.now();
      if (attempted) continue;
      const [active, count] = await Promise.all([activeCall(), answer.count()]);
      if (active) continue;
      if (count !== 1) {
        report('Incoming call detected, waiting for a unique answer button');
        continue;
      }
      report('Answering incoming call');

      // Snapshot the live matches. A transient prompt can disappear between
      // detection and inspection, so retry on the next tick without auto-wait.
      const target = await answer.evaluateAll((matches) => {
        if (matches.length !== 1) return null;
        const [el] = matches;
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
          native: el.matches('button,input[type=button]'),
          disabled: !!el.closest(':disabled,[aria-disabled="true"],[inert]'),
          covered: !el.contains(hit),
          modal: !!document.querySelector('dialog[open],[aria-modal=true]'),
        };
      });
      if (!target) continue;
      console.log('[INPUT]', JSON.stringify(target));
      if (target.disabled || target.covered) {
        report('Answer disabled or covered, waiting for prompt');
        continue;
      }
      console.log('[TIMING] detected-to-answer-ms', Math.round(performance.now() - detectedAt));
      // Native controls support keyboard activation even during animation.
      // For custom controls use Playwright's checked pointer input.
      if (target.native) await answer.press('Enter', { timeout: 300 });
      else await answer.click({ timeout: 400 });
      attempted = true;
      report('Answer input sent, checking for active call');
      let previousCheck;
      const deadline = Date.now() + 15000;
      let gone = false;
      while (!page.isClosed() && !(await activeCall())) {
        const ringing = (await incoming.count()) > 0;
        const state = process.env.CALL_DEBUG === '1' ? await page.evaluate(callState) : {};
        const check = JSON.stringify({ ...state, ringing, windows: page.context().pages().length });
        if (check !== previousCheck) {
          console.log('[CHECK]', check);
          previousCheck = check;
        }
        if (!ringing) gone = true;
        if (gone && ringing) {
          detectedAt = performance.now();
          attempted = false;
          break;
        }
        if (Date.now() >= deadline) {
          report('Answer unconfirmed, no visible hangup control');
          break;
        }
        await delay(Math.min(interval, 40));
      }
      if (!attempted || page.isClosed() || !(await activeCall())) continue;
      console.log('[TIMING] detected-to-active-ms', Math.round(performance.now() - detectedAt));
      const ringStart = detectedAt;
      detectedAt = undefined;
      if (!speech) report('Connected, transcription off');
      const controller = new AbortController();
      const listening =
        speech &&
        handleSpeech({
          ringStart,
          speech,
          greeting,
          ai,
          emit,
          signal: controller.signal,
          report,
          hangup: async () => {
            if (controller.signal.aborted) return;
            const targets = [];
            for (const p of page.context().pages()) {
              if (p.isClosed() || !p.url().startsWith('https://web.whatsapp.com/')) continue;
              const target = controls(p, selectors).end;
              const count = await target.count();
              if (count > 1) {
                report('Automatic hangup skipped: ambiguous controls');
                return;
              }
              if (count === 1) targets.push(target);
            }
            if (controller.signal.aborted || targets.length !== 1) {
              report('Automatic hangup skipped: no unique control');
              return;
            }
            await targets[0].click({ timeout: 3000 });
            report('Automatic hangup requested after farewell');
          },
        }).catch((error) => {
          if (!controller.signal.aborted) {
            console.error('[SPEECH]', error.message);
            report('Speech stopped for this call, check logs');
          }
        });
      try {
        let misses = 0;
        while (!page.isClosed() && misses < 3) {
          await delay(interval);
          misses = (await activeCall()) ? 0 : misses + 1;
        }
      } finally {
        controller.abort();
        emit?.('end');
        await listening;
      }
      report('Call ended');
      attempted = false;
      report(waiting);
    } catch (error) {
      await delay(detectedAt ? 30 : 150);
      if (!page.isClosed()) report('Call monitoring error - ' + error.message.split('\n')[0]);
    }
  }
  report('Browser closed');
}
