import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { schedule } from '../extras/hospital/schedule.js';
import { channelSession } from '../extras/hospital/booking.js';
import { clinicRequest } from '../extras/hospital/routes.js';

const clock = () => new Date('2026-12-31T19:00Z');
const date = '2027-01-02';
const request = { doctor: 'maya', date, time: '09:00', name: 'Nimal' };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'clinic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, store: schedule(dir, clock) };
}
const signal = new AbortController().signal;
// Supply the structured output of one interpreter request per caller turn.
function intents(...values) {
  return () => {
    const next = values.shift();
    if (!next) throw Error('Missing mock intent');
    return typeof next === 'string' ? { intent: next } : { ...next };
  };
}
const proposeNilu = { intent: 'clarify_doctor', doctor: 'nilu' };
const nilu = { doctor: 'nilu' };
const morning = { period: 'morning' };
const afternoon = { period: 'afternoon' };
const mayaDays = { intent: 'days', doctor: 'maya' };

test('Colombo rollover, sample, past, conflict and restart', (t) => {
  const { store, dir } = fixture(t);
  assert.equal(store.dates()[0], '2027-01-01');
  assert.equal(store.reserve({ ...request, time: '10:00' }), null);
  assert.equal(store.reserve({ ...request, date: '2026-12-31' }), null);
  assert.equal(store.reserve({ ...request, doctor: '../test' }), null);
  assert.equal(store.reserve({ ...request, name: '<script>' }), null);
  assert.ok(store.reserve(request));
  const other = schedule(dir, clock);
  assert.equal(other.reserve(request), null);
  assert.equal(other.slot('maya', date, '09:00').booking.name, 'Nimal');
  assert.ok(other.slot('kamal', date, '09:00').free);
  assert.equal(
    schedule(dir, () => new Date('2027-01-02T06:00Z')).reserve({ ...request, time: '11:00' }),
    null,
  );
});
test('caller asks date by date, selects time, hears readback and confirms once', async (t) => {
  const { store } = fixture(t);
  const fields = [
    { doctor: 'maya', date: '2027-01-01', time: '10:00' },
    { intent: 'next' },
    { time: '09:00' },
    { name: 'Nimal' },
    { intent: 'confirm' },
    { intent: 'confirm' },
    { intent: 'confirm' },
    { intent: 'finish' },
  ];
  const call = channelSession(store, {}, () => fields.shift());
  const ask = (text, lang = 'en-US') => {
    call.received();
    return call.answer(text, lang, signal);
  };
  assert.match(await ask('Maya today at ten'), /unavailable/);
  assert.match(await ask('next day'), /tomorrow.*9 AM/);
  assert.match(await ask('9 AM'), /patient’s name/);
  assert.match(await ask('Nimal'), /Nimal.*tomorrow.*9 AM.*Shall/);
  assert.match(await ask('Yes'), /Shall/);
  assert.ok(store.slot('maya', date, '09:00').free);
  call.playing();
  call.played();
  assert.match(await ask('ඔව්.', 'si-LK'), /සාර්ථකව වෙන් කර ඇත/);
  assert.match(await ask('Yes'), /confirmed/);
  assert.ok(call.shouldHangup(await ask('No.')));
  assert.equal(store.slot('maya', date, '09:00').booking.source, 'Call');
});
test('refusal and simultaneous desk booking prevent phone confirmation', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(request, 'cancel', request, 'confirm'));
  const ask = (text) => call.answer(text, 'en-US', signal);
  await ask('Book Maya tomorrow 9 for Nimal');
  call.playing();
  call.played();
  assert.match(await ask('No'), /nothing was booked/i);
  assert.ok(store.slot('maya', date, '09:00').free);
  await ask('Book Maya tomorrow 9 for Nimal');
  call.playing();
  call.played();
  store.reserve({ ...request, name: 'Other' }, 'Desk');
  assert.match(await ask('Yes'), /no longer available/);
  assert.equal(store.slot('maya', date, '09:00').booking.name, 'Other');
});
test(
  'dashboard shows desk and phone reservations for chosen date',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const { chromium } = await import('playwright');
    const { store } = fixture(t);
    const server = createServer((req, res) => clinicRequest(req, res, store));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 375, height: 790 } });
    page.setDefaultTimeout(4000);
    await page.goto('http://127.0.0.1:' + server.address().port + '/hospital');
    await page.getByText('Tomorrow', { exact: true }).click();
    await page
      .getByText(/January 2|2 Jan ·/)
      .first()
      .waitFor();
    await page.locator('.slot').first().click();
    await page.locator('#patient').fill('Test');
    await page.getByText('Confirm booking').click();
    await page.getByText(/Test · Desk/).waitFor();
    assert.ok(store.reserve({ ...request, time: '11:00' }));
    await page.evaluate(() => load());
    await page.getByText(/Nimal · Call/).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  },
);

test(
  'phone audio handler reads back a simulated Azure extraction and commits on spoken yes',
  { timeout: 4000 },
  async (t) => {
    const { handleSpeech } = await import('../src/greeting.js');
    const { store } = fixture(t);
    const c = new AbortController();
    const replies = [];
    let say;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const requestBody = JSON.parse(opts.body);
      assert.match(requestBody.messages[0].content, /Colombo/);
      const event = {
        choices: [
          {
            finish_reason: 'stop',
            delta: {
              content: JSON.stringify(
                requestBody.messages.at(-1).content === 'Yes'
                  ? { intent: 'confirm' }
                  : { ...request, name: 'නිමල්' },
              ),
            },
          },
        ],
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n');
    });
    await handleSpeech({
      ai: { clinic: store, model: 'demo' },
      speech: { language: 'si-LK', bilingual: true },
      signal: c.signal,
      log: () => {},
      report: () => {},
      recognize: async ({ onText }) => {
        say = onText;
        const done = once(c.signal, 'abort');
        say('හෙට උදේ නවයට ඩොක්ටර් මායා නිමල් නමට චැනල් කරන්න', 'si-LK');
        await done;
      },
      synthesize: async (_, { text }) => text,
      play: async (text) => {
        replies.push(text);
        if (replies.length === 1) setImmediate(() => say('Yes', 'en-US'));
        else c.abort();
      },
    });
    assert.match(replies[0], /මායා.*හෙට.*උදේ නවය.*නිමල්.*වෙන් කරන්නද/);
    assert.match(replies[1], /සාර්ථකව වෙන් කර ඇත/);
    assert.equal(store.slot('maya', date, '09:00').booking.name, 'නිමල්');
  },
);

test(
  'Yeah, book it during the spoken question saves the corrected name after the model confirms consent',
  { timeout: 3000 },
  async (t) => {
    const { handleSpeech } = await import('../src/greeting.js');
    const { dir } = fixture(t);
    const store = schedule(dir, () => new Date('2026-12-21T05:00Z'));
    const turns = [
      ['Doctor Kamal tomorrow', { doctor: 'kamal', date: '2026-12-22' }],
      ['I just want 25th December.', { date: '2026-12-25' }],
      ['Can I reserve 3:00 PM?', { time: '15:00' }],
      ['Umm, my name is David.', { name: 'David' }],
      ['Damian.', { name: 'Damian' }],
    ];
    const c = new AbortController(),
      replies = [];
    let handlers;
    t.mock.method(globalThis, 'fetch', async (_, opts) => {
      const [text, fields] = turns.shift() || ['Yeah, book it.', { intent: 'confirm' }];
      assert.equal(JSON.parse(opts.body).messages.at(-1).content, text);
      const event = {
        choices: [{ finish_reason: 'stop', delta: { content: JSON.stringify(fields) } }],
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n');
    });
    await handleSpeech({
      ai: { clinic: store, model: 'demo' },
      speech: { language: 'en-US' },
      signal: c.signal,
      report: () => {},
      log: () => {},
      recognize: async (input) => {
        handlers = input;
        const done = once(c.signal, 'abort');
        input.onText(turns[0][0]);
        await done;
      },
      synthesize: async (_, { text }) => text,
      play: async (text, signal) => {
        replies.push(text);
        if (turns.length) setImmediate(() => handlers.onText(turns[0][0]));
        else if (replies.length === 5) {
          handlers.onPartial('Yeah');
          handlers.onText('Yeah, book it.');
          assert.equal(signal.aborted, false);
          assert.equal(store.slot('kamal', '2026-12-25', '15:00').free, true);
        } else c.abort();
      },
    });
    assert.match(replies[3], /David.*Shall/);
    assert.match(replies[4], /Damian.*Kamal.*December 25.*3 PM.*Shall/);
    assert.match(replies[5], /confirmed.*booking reference/);
    assert.equal(store.slot('kamal', '2026-12-25', '15:00').booking.name, 'Damian');
    assert.equal(fetch.mock.calls.length, 6);
  },
);

test('interrupted or failed readback cannot authorize a reservation', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(request, 'confirm'));
  await call.answer('Book Maya for Nimal', 'en-US', signal);
  call.playing();
  call.received();
  call.stopped();
  assert.match(await call.answer('Yeah, book it.', 'en-US', signal), /Shall/);
  assert.ok(store.slot('maya', date, '09:00').free);
});

test('misheard doctor and period confirmations keep the date without reserving', async (t) => {
  const { store } = fixture(t);
  for (const transcript of ['Manila, Fernando.', 'Neeru, Fernando.']) {
    const call = channelSession(
      store,
      {},
      intents(proposeNilu, nilu, { date }, 'clarify_period', morning, 'unknown', afternoon),
    );
    const ask = (text) => call.answer(text, 'en-US', signal);
    assert.match(await ask(transcript), /Do you mean Dr Nilu Fernando/);
    assert.match(await ask('Yeah.'), /Which day.*Nilu/);
    assert.match(await ask('From tomorrow.'), /Nilu Fernando.*tomorrow.*3 PM/);
    assert.match(await ask('I prefer Mori.'), /mean morning/);
    const slots = await ask('Correct.');
    assert.match(slots, /Nilu Fernando.*tomorrow.*9 AM, 11 AM/);
    assert.doesNotMatch(slots, /PM|10 AM/);
    assert.match(await ask('hmm'), /Nilu Fernando.*tomorrow.*9 AM/);
    assert.match(await ask('Afternoon'), /2 PM, 3 PM, 4 PM/);
    assert.ok(store.slot('nilu', date, '09:00').free);
  }
});
test('Sinhala clarification, rejection and a language switch retain the appointment', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents(proposeNilu, 'list', proposeNilu, nilu, { date }, 'clarify_period', morning, afternoon),
  );
  const ask = (text) => call.answer(text, 'si-LK', signal);
  assert.match(await ask('නීරු ප්‍රනාන්දු'), /නිලූ/);
  assert.match(await ask('නෑ'), /කාවද/);
  assert.match(await ask('මනිලා ප්‍රනාන්දු'), /නිලූ/);
  assert.match(await ask('ඔව්'), /කවදාටද/);
  assert.match(await ask('හෙට'), /හෙට.*නිලූ/);
  assert.match(await ask('මෝරි'), /උදේ/);
  assert.match(await ask('හරි'), /උදේ නවය.*උදේ එකොළහ/);
  assert.match(await call.answer('afternoon', 'en-US', signal), /Nilu Fernando.*tomorrow.*2 PM/);
});

test('hospital opening handles repeated agreement and date clarification through the model', async (t) => {
  const { store } = fixture(t);
  for (const confirmation of [
    'Yeah, correct.',
    'Yeah, yeah.',
    'Yes, that’s right.',
    'Yeah, of course.',
  ]) {
    const call = channelSession(
      store,
      {},
      intents('switch', proposeNilu, nilu, 'clarify_date', 'clarify_date', {
        date: store.dates()[2],
      }),
    );
    const ask = (text) => call.answer(text, 'en-US', signal);
    assert.match(
      await ask('Excuse the English language.'),
      /^Okay, let’s continue in English.*Which doctor/,
    );
    assert.match(await ask('Amnil, Fernando.'), /Do you mean Dr Nilu Fernando/);
    assert.match(await ask(confirmation), /Which day.*Nilu Fernando/);
    assert.match(await ask('Yeah, yeah.'), /What date/);
    assert.match(await ask('Tomorrow. After tomorrow.'), /What date/);
    assert.match(await ask('Day after tomorrow.'), /Nilu Fernando.*January 3.*4 PM/);
    assert.ok(store.slot('nilu', store.dates()[2], '16:00').free);
  }
});

test('a caller can repeat or correct a proposed doctor in either language', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(proposeNilu, 'repeat', { doctor: 'maya' }));
  const ask = (text) => call.answer(text, 'en-US', signal);
  const proposal = await ask('Amnil, Fernando.');
  assert.equal(await ask('Sorry?'), proposal);
  assert.match(await ask('Yeah, actually Maya Silva.'), /Which day.*Maya Silva/);
  const si = channelSession(store, {}, intents(proposeNilu, nilu));
  await si.answer('නීරු ප්‍රනාන්දු', 'si-LK', signal);
  assert.match(await si.answer('ඔව්, ඔව්.', 'si-LK', signal), /නිලූ.*කවදාටද/);
});

test('a clear doctor name goes straight to the date even after a misheard name', async (t) => {
  const { store } = fixture(t);
  for (const name of ['Nilu Fernando', 'Dr. Nilu Fernando, please.', 'Nilu']) {
    const call = channelSession(
      store,
      {},
      intents('switch', ...(name === 'Nilu' ? [proposeNilu] : []), nilu),
    );
    const ask = (text) => call.answer(text, 'en-US', signal);
    assert.match(await ask('English'), /^Okay, let’s continue in English\. Which doctor/);
    if (name === 'Nilu') await ask('Amnil Fernando');
    assert.match(await ask(name), /^Which day.*Nilu Fernando/);
  }
  const call = channelSession(store, {}, intents(nilu));
  assert.match(await call.answer('නිලූ ප්‍රනාන්දු', 'si-LK', signal), /නිලූ.*කවදාටද/);
});

test('keeps an early patient name while asking for an exact morning time', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents(
      { doctor: 'kamal', date, ...morning },
      { name: 'Andrew' },
      { name: 'Andrew Garfield' },
      { name: 'Andrew Garfield' },
      { time: '09:00' },
      'confirm',
    ),
  );
  const ask = (text) => call.answer(text, 'en-US', signal);
  const times = await ask('Doctor Kamal tomorrow morning');
  assert.match(times, /9 AM, 11 AM/);
  assert.doesNotMatch(times, /name|book/i);
  assert.match(await ask("I'm Andrew. Hello."), /Thanks, Andrew\. .*Which time/);
  assert.match(await ask('From Andrew Garfield.'), /Thanks, Andrew Garfield\. .*Which time/);
  assert.match(await ask('Patient name is Andrew Garfield.'), /Andrew Garfield.*Which time/);
  assert.match(await ask('Nine'), /Andrew Garfield.*Kamal.*9 AM.*Shall I book/);
  assert.ok(store.slot('kamal', date, '09:00').free);
  call.playing();
  call.played();
  await ask('Yes');
  assert.equal(store.slot('kamal', date, '09:00').booking.name, 'Andrew Garfield');
});

test('explicit name correction replaces the first name and needs a fresh readback', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents(
      { doctor: 'kamal', date, time: '11:00' },
      { name: 'Andrew' },
      { name: 'Andrew Garfield' },
      'confirm',
    ),
  );
  const ask = (text) => call.answer(text, 'en-US', signal);
  assert.match(await ask('Kamal tomorrow at eleven'), /patient’s name/);
  assert.match(await ask("I'm Andrew. Hello."), /Andrew\..*Shall/);
  call.playing();
  call.played();
  assert.match(await ask('Patient name is Andrew Garfield.'), /Andrew Garfield.*Shall/);
  assert.match(await ask('Yes'), /Shall/);
  assert.ok(store.slot('kamal', date, '11:00').free);
});

test('language request preserves a suggested doctor, finish needs no booking or thanks', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(proposeNilu, 'switch', nilu, 'switch', 'finish'));
  const ask = (text, lang) => {
    call.received();
    return call.answer(text, lang, signal);
  };
  assert.match(await ask('Manila Fernando', 'en-US'), /Nilu/);
  assert.match(await ask('Continue in Sinhala', 'si-LK'), /^හරි, අපි සිංහලෙන් කතා කරමු\..*නිලූ/);
  assert.match(await ask('ඔව්', 'si-LK'), /කවදාටද/);
  assert.match(
    await ask('Can we continue in English?', 'en-US'),
    /^Okay, let’s continue in English\. Which day.*Nilu/,
  );
  const end = await ask('මට තව උදව් ඕන නෑ', 'si-LK');
  assert.match(end, /සුබ දවසක්/);
  assert.ok(call.shouldHangup(end));
  call.received();
  assert.ok(!call.shouldHangup(end));
});

test('misheard names and audio checks keep the slot and accept spelled letters', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents(
      { doctor: 'kamal', date, time: '11:00' },
      'unknown',
      'unknown',
      'audio_check',
      'audio_check',
      { name: 'Andrew' },
    ),
  );
  const ask = (text) => {
    call.received();
    return call.answer(text, 'en-US', signal);
  };
  assert.match(await ask('Kamal tomorrow at eleven'), /patient’s name/);
  assert.match(await ask('Some noise. Broken words.'), /first name slowly/);
  assert.match(await ask('පැහැදිලි නැහැ.'), /spell/);
  assert.match(await ask('හලෝ.'), /I can hear you/);
  assert.match(await ask('Hello.'), /I can hear you/);
  assert.match(await ask('A-N-D-R-E-W.'), /Andrew.*Kamal.*11 AM.*Shall/);
  assert.ok(store.slot('kamal', date, '11:00').free);
});

test('hospital silence prompts once then closes without replaying the last question', async (t) => {
  const { handleSpeech } = await import('../src/greeting.js');
  const { store } = fixture(t);
  const controller = new AbortController();
  const played = [];
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  let ready;
  const listening = new Promise((resolve) => {
    ready = resolve;
  });
  const task = handleSpeech({
    speech: { language: 'en-US' },
    ai: { clinic: store },
    signal: controller.signal,
    report() {},
    log() {},
    recognize: async () => {
      const done = once(controller.signal, 'abort');
      ready();
      await done;
    },
    synthesize: async (_, { text }) => text,
    play: async (text) => played.push(text),
    hangup: () => controller.abort(),
  });
  await listening;
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  await advance(11000);
  assert.deepEqual(played, []);
  await advance(1000);
  await advance(17000);
  assert.deepEqual(played, ['Can you hear me?']);
  await advance(1000);
  assert.equal(controller.signal.aborted, true);
  await task;
  assert.equal(played.length, 2);
  assert.match(played[1], /Thank you for calling/);
});

test('only reusable schedule prompts can enter the Sinhala voice pool', async (t) => {
  const { store } = fixture(t);
  const fields = [
    { doctor: 'maya', date, time: '09:00' },
    { name: 'Nimal' },
    { intent: 'confirm' },
  ];
  const call = channelSession(store, {}, () => fields.shift());
  const ask = async (text) => {
    call.received();
    const answer = await call.answer(text, 'si-LK', signal);
    return call.reusable(answer);
  };
  assert.equal(await ask('උදේ නවයට'), true);
  assert.equal(await ask('Nimal'), false);
  call.playing();
  call.played();
  assert.equal(await ask('ඔව්'), false);
});

test('Sinhala day inquiries skip full dates and follow the offered ordinal, refreshing times', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(mayaDays, { date: store.dates()[2] }));
  const ask = (words) => call.answer(words, 'si-LK', signal);
  for (const time of ['09:00', '11:00', '14:00', '15:00', '16:00'])
    assert.ok(store.reserve({ ...request, time }));
  const answer = await ask('ඩොක්ටර් මායා ඉන්න දවස් මොනවද?');
  assert.match(answer, /මායා සිල්වා.*අද සිකුරාදා.*අනිද්දා ඉරිදා.*සඳුදා/);
  assert.doesNotMatch(answer, /හෙට|කවදාටද/);
  assert.ok(call.reusable(answer));
  assert.ok(store.reserve({ ...request, date: store.dates()[2] }));
  const times = await ask('දෙවෙනි එක');
  assert.match(times, /ජනවාරි තුන.*මායා.*උදේ එකොළහ/);
  assert.doesNotMatch(times, /උදේ නවය/);
});

test('Maya stays selected across Sinhala follow-ups, mixed speech and more days', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents(mayaDays, 'more_days', { date: store.dates()[3] }, 'days', { date }),
  );
  const ask = (words) => call.answer(words, 'si-LK', signal);
  assert.match(await ask('Doctor Maya මොන දවස්වලද ඉන්නේ?'), /මායා.*හෙට/);
  assert.match(await ask('වෙන දවස් තියෙනවද?'), /ජනවාරි හතර.*ජනවාරි පහ/);
  assert.match(await ask('සඳුදා'), /ජනවාරි හතර.*මායා.*උදේ/);
  assert.match(await ask('කවද්ද ඉන්නේ'), /මායා.*හෙට/);
  assert.match(await ask('හෙට හොඳයි'), /හෙට.*මායා.*උදේ/);
});

test('a date prompt can recover from unclear speech or hidden intent without looping', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents({ doctor: 'maya' }, 'days', 'unknown', { date }));
  const ask = (words) => call.answer(words, 'si-LK', signal);
  assert.match(await ask('මායා'), /කවදාටද/);
  assert.match(await ask('හරි බලමු'), /මායා.*අද.*හෙට/);
  assert.match(await ask('මොකක්'), /පැහැදිලිව/);
  assert.match(await ask('හෙට'), /හෙට.*මායා.*උදේ/);
  const other = channelSession(store, {}, () => ({ intent: 'days', doctor: 'kamal' }));
  assert.match(await other.answer('ලබාගත හැකි දින කියන්න', 'si-LK', signal), /කමල්.*අද.*හෙට/);
});

test('asking about days during confirmation never gives consent', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents(request, mayaDays));
  await call.answer('book for Nimal', 'en-US', signal);
  call.playing();
  call.played();
  assert.match(await call.answer('ඩොක්ටර් මායා කවදා එනවද?', 'si-LK', signal), /මායා.*අද.*හෙට/);
  assert.equal(call.confirming(), false);
  assert.ok(store.slot('maya', date, '09:00').free);
});

test(
  'the caller can finish a Sinhala day question before the previous prompt plays',
  { timeout: 3000 },
  async (t) => {
    const { handleSpeech } = await import('../src/greeting.js');
    const { store } = fixture(t);
    const c = new AbortController();
    const replies = [];
    const contexts = [];
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
      const { messages } = JSON.parse(body);
      contexts.push(JSON.parse(messages.at(-2).content));
      const intent = contexts.length === 1 ? { doctor: 'maya' } : { intent: 'days' };
      const event = {
        choices: [{ finish_reason: 'stop', delta: { content: JSON.stringify(intent) } }],
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n');
    });
    await handleSpeech({
      ai: { clinic: store },
      speech: { language: 'si-LK', bilingual: true },
      signal: c.signal,
      log: () => {},
      report: () => {},
      recognize: async ({ onText, phrases }) => {
        const done = once(c.signal, 'abort');
        assert.ok(phrases.includes('ඩොක්ටර් මායා'));
        onText('ඩොක්ටර් මායා', 'si-LK');
        onText('මොන දවස්වලද ඉන්නේ?', 'si-LK');
        await done;
      },
      synthesize: async (_, { text }) => text,
      play: async (text) => {
        replies.push(text);
        c.abort();
      },
    });
    assert.equal(contexts.length, 2);
    assert.equal(contexts[1].draft.doctor, 'maya');
    assert.equal(contexts[1].history[0].caller, 'ඩොක්ටර් මායා');
    assert.equal(replies.length, 1);
    assert.match(replies[0], /මායා.*අද.*හෙට/);
  },
);

test('the interpreter receives every turn and the full history, including short and ambiguous replies', async (t) => {
  const { store } = fixture(t);
  const seen = [];
  const call = channelSession(store, {}, async (_, text, state, dates, signal, ctx) => {
    seen.push({ text, ctx });
    return { intent: 'days', doctor: 'maya' };
  });
  const turns = [
    'Hi',
    'Yes',
    'හෙට',
    'first',
    'hello',
    'මායා',
    'නෑ',
    'හරි',
    'Maya',
    'tomorrow',
    'හෙටට',
  ];
  for (const text of turns) {
    call.received();
    assert.match(await call.answer(text, 'si-LK', signal), /මායා.*අද.*හෙට/);
  }
  assert.deepEqual(
    seen.map((turn) => turn.text),
    turns,
  );
  assert.deepEqual(
    seen.at(-1).ctx.history.map((turn) => turn.caller),
    turns.slice(0, -1),
  );
  assert.deepEqual(seen.at(-1).ctx.offeredDays, store.dates().slice(0, 3));
});

test('Gemini text is optional and Azure receives the original transcript on failure', async (t) => {
  const { store } = fixture(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url, body });
    if (url.endsWith('/intent')) return new Response('', { status: 503 });
    const event = {
      choices: [{ finish_reason: 'stop', delta: { content: JSON.stringify(mayaDays) } }],
    };
    return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n');
  });
  const call = channelSession(store, {
    intentToken: 'dummy',
    url: 'https://example.org/azure',
    model: 'test',
  });
  const transcript = 'එයා එන දවසක් කියන්නකෝ';
  assert.match(await call.answer(transcript, 'si-LK', signal), /මායා.*අද.*හෙට/);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.text, transcript);
  assert.equal(requests[1].body.messages.at(-1).content, transcript);
  assert.equal(requests[1].body.messages.at(-2).content, requests[0].body.context);
});

test(
  'a Sinhala choice during the welcome interrupts English and stays selected',
  { timeout: 4000 },
  async (t) => {
    const { handleSpeech } = await import('../src/greeting.js');
    const { store } = fixture(t);
    const c = new AbortController();
    let handlers,
      stopped = false;
    const voices = [];
    const choices = [{ intent: 'switch', requestedLanguage: 'si-LK' }, mayaDays];
    t.mock.method(globalThis, 'fetch', async () => {
      const event = {
        choices: [{ finish_reason: 'stop', delta: { content: JSON.stringify(choices.shift()) } }],
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n');
    });
    await handleSpeech({
      ai: { clinic: store },
      speech: { language: 'si-LK', bilingual: true },
      greeting: 'welcome',
      settleMs: 5,
      signal: c.signal,
      log: () => {},
      report: () => {},
      recognize: async (callbacks) => {
        handlers = callbacks;
        await once(c.signal, 'abort');
      },
      synthesize: async (_, opts) => opts,
      play: async (audio, signal) => {
        if (audio === 'welcome') {
          handlers.onPartial('සිංහල');
          stopped = signal.aborted;
          handlers.onText('සිංහල', 'en-US');
          signal.throwIfAborted();
        }
        voices.push(audio);
        if (voices.length === 1) setImmediate(() => handlers.onText('Doctor Maya', 'en-US'));
        else c.abort();
      },
    });
    assert.ok(stopped);
    assert.match(voices[0].text, /සිංහලෙන්/);
    assert.match(voices[1].text, /මායා/);
    assert.ok(voices.every((v) => v.voice.startsWith('si-LK')));
  },
);

test('a repeated Sinhala date prompt offers real dates instead', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(store, {}, intents({ doctor: 'maya' }, 'unknown'));
  assert.match(await call.answer('මායා', 'si-LK', signal), /කවදාටද/);
  assert.match(await call.answer('කියන්න', 'si-LK', signal), /මායා.*අද.*හෙට/);
});

test('public doctor prompts use Gemini even with a private patient name and never revive an old slot', async (t) => {
  const { store } = fixture(t);
  const model = intents(
    { ...request, doctor: 'kamal' },
    'list',
    'list',
    { intent: 'unknown', doctor: 'kamal' },
    { doctor: 'maya' },
  );
  const call = channelSession(store, {}, model);
  const ask = (text) => call.answer(text, 'si-LK', signal);
  assert.equal(call.reusable(await ask('Nimal')), false);
  for (const text of ['ලැයිස්තුව', 'ලැයිස්තුව', 'I have it.', 'මායා']) {
    const reply = await ask(text);
    assert.ok(call.reusable(reply));
    assert.doesNotMatch(reply, /Nimal/);
    if (text === 'I have it.') assert.doesNotMatch(reply, /කමල්/);
    if (text === 'මායා') assert.match(reply, /මායා.*කවදාටද/);
  }
});

test('unclear speech does not reset the draft, repeat indefinitely or confirm', async (t) => {
  const { store } = fixture(t);
  const call = channelSession(
    store,
    {},
    intents({ doctor: 'maya' }, 'unknown', 'unknown', 'unknown', { date }),
  );
  const ask = (text) => call.answer(text, 'si-LK', signal);
  await ask('මායා');
  const first = await ask('...');
  assert.notEqual(await ask('...'), first);
  assert.equal(await ask('...'), '');
  assert.match(await ask('හෙට'), /හෙට.*මායා/);
});
