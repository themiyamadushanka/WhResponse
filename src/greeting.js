import { liveSession } from './clinic-live.js';
import { hasSinhalaTts, remoteSinhalaTts, warmSinhala } from './remote-sinhala-tts.js';
import { languageSelector } from './language.js';
import { geminiText, geminiVoice, failover } from './gemini.js';
import { farewell, conversation, streamReply } from './assistant.js';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { keepListening } from './lifecycle.js';
import { listenTurns } from './voice-input.js';
import { transcribe } from './audio.js';

async function remoteChat(token, messages, signal) {
  const [instruction, ...turns] = messages;
  const contents = turns.map(m => m.content);
  contents[0] = instruction.content + '\n\nCaller: ' + contents[0];
  const response = await fetch('https://whresponse-gemini-tts.onrender.com/chat', {
    method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: contents }),
  });
  if (!response.ok) { await response.body?.cancel(); throw Error('HTTP ' + response.status); }
  const { answer } = await response.json();
  if (typeof answer !== 'string' || !answer.trim()) throw Error('Empty text');
  return answer.trim();
}

function sinhalaRate() {
  return Number(process.env.SINHALA_RATE || -12);
}

export function greetingOptions(language, env = process.env) {
  const sinhala = language === 'si-LK';
  return {
    voice: env.GREETING_VOICE || (sinhala ? 'si-LK-ThiliniNeural' : 'en-US-JennyNeural'),
    text:
      env.GREETING_TEXT ||
      (sinhala
        ? 'සුබ උදෑසනක්! ඔබට සහාය වන්නේ කෙසේද?'
        : 'Hello! Your words will be transcribed. Please speak now.'),
  };
}

// Use the regional REST endpoint for greetings and replies so the VPS
// can report an actionable HTTP status without printing credentials.
export async function synthesizeGreeting(
  { key, region },
  { voice, text, signal, rate = voice.startsWith('si-LK-') ? sinhalaRate() : 0 },
  request = fetch,
) {
  if (!/^[a-z0-9]+$/.test(region)) throw Error('Use a region code such as eastasia');
  const locale = voice.match(/^([a-z]{2,3}-[A-Z]{2})-[a-zA-Z0-9:-]+$/)?.[1];
  if (!locale) throw Error('Invalid GREETING_VOICE name');
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  if (!Number.isInteger(rate) || Math.abs(rate) > 30)
    throw Error('SINHALA_RATE and REPLY_RATE must be integers from -30 to 30');
  const paced =
    locale === 'si-LK'
      ? escaped.replace(/([.!?।])\s+(?=\S)/gu, '$1<break time="200ms"/> ')
      : escaped;
  const spoken = rate ? `<prosody rate="${rate > 0 ? '+' : ''}${rate}%">${paced}</prosody>` : paced;
  const body = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}"><voice name="${voice}">${spoken}</voice></speak>`;
  const hints = {
    400: 'Check the greeting text and voice for this region',
    401: 'Check that the Speech key and region belong to the same resource',
    403: 'Check resource access, key authentication and network restrictions',
    429: 'Speech rate limit or capacity reached. Retry later',
  };
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await request(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body,
      headers: {
        'Ocp-Apim-Subscription-Key': key.trim(),
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'raw-16khz-16bit-mono-pcm',
        'User-Agent': 'WhResponse',
      },
    });
  } catch (error) {
    if (error.name === 'TimeoutError') throw Error('Azure greeting timed out');
    throw Error('Cannot reach Azure Speech. Check region, DNS and outbound HTTPS');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(
      `Azure greeting HTTP ${response.status} (${region}). ${hints[response.status] || 'Check Azure Speech service availability'}`,
    );
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (
    !audio.length ||
    audio.length % 2 ||
    !/^(audio[/]|application[/]octet-stream)/i.test(response.headers.get('content-type'))
  ) {
    throw Error('Azure returned invalid greeting audio');
  }
  return audio;
}

// Startup audio is reusable across calls, so never retain a consumed stream.
export async function prepareGreeting(speech, options) {
  if (!options.voice.startsWith('si-LK-') || !hasSinhalaTts())
    return synthesizeGreeting(speech, options);
  let ready;
  const fill = warmSinhala(options.text).then((pcm) => {
    if (pcm) {
      const mono = Buffer.alloc(Math.floor(pcm.length / 3) * 2);
      for (let i = 0; i < mono.length; i += 2) {
        const pos = i * 1.5;
        const sample =
          pos % 2
            ? (pcm.readInt16LE(pos - 1) + pcm.readInt16LE(pos + 1)) / 2
            : pcm.readInt16LE(pos);
        mono.writeInt16LE(Math.round(sample), i);
      }
      ready = mono;
    }
  });
  await Promise.race([fill, delay(speech.preferGemini ? 5000 : 30)]);
  if (!ready) {
    const backup = await synthesizeGreeting(speech, options);
    ready ??= backup;
  }
  return () => ready;
}

export function playGreeting(audio, signal) {
  if (typeof audio === 'function') audio = audio();
  const { pcm, rate, stream } = Buffer.isBuffer(audio) ? { pcm: audio, rate: 16000 } : audio;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const player = spawn(
      'pacat',
      [
        '--playback',
        '--device=wa_mic',
        '--raw',
        '--format=s16le',
        '--rate=' + rate,
        '--channels=1',
        '--latency-msec=180',
      ],
      {
        signal,
        stdio: ['pipe', 'ignore', 'inherit'],
        timeout: stream ? 180000 : 5000 + Math.ceil((pcm.length * 500) / rate),
      },
    );
    player.once('error', reject);
    player.stdin.on('error', reject);
    player.once('close', (code) =>
      code === 0 ? resolve() : reject(Error('Greeting playback failed')),
    );
    if (stream) {
      pipeline(stream, player.stdin, { signal }).catch((error) => {
        player.kill();
        reject(error);
      });
    } else player.stdin.end(pcm);
  });
}

export async function handleSpeech({
  speech,
  greeting,
  signal,
  report,
  ai,
  emit = () => {},
  ask,
  hangup,
  synthesize = synthesizeGreeting,
  play = playGreeting,
  recognize = transcribe,
  connectLive = liveSession,
  settleMs = 40,
  ringStart,
  preparedLive,
  log = console.log,
}) {
  const geminiSpeech = ai?.speechToken;
  let inputLocale = speech?.language;
  let missed = false;
  const recentPrompts = [];
  const earlyListen = greeting && ai?.clinic && speech?.bilingual;
  const welcome = new AbortController();
  async function greet(signal) {
    report('Connected, playing greeting');
    await delay(settleMs, undefined, { signal });
    if (ringStart != null)
      log('[TIMING] detected-to-playback-request-ms', Math.round(performance.now() - ringStart));
    await play(greeting, signal);
  }
  if (greeting && !earlyListen) await greet(signal);
  if (ai?.live && !ai.clinic && ai.speechToken && process.env.GENERAL_NATIVE_LIVE !== '0' && !signal.aborted) {
    try {
      const result = await connectLive({ general: true, prepared: preparedLive, signal, token: ai.speechToken, onSpeech: () => {}, emit, log });
      if (result?.reason === 'idle-timeout' && hangup && !signal.aborted) {
        log('[LIVE] Ending idle call');
        await hangup();
        return;
      }
    } catch (error) { log('[LIVE] General unavailable', error.name); }
    if (signal.aborted) return;
    log('[LIVE] General fallback to standard speech pipeline');
  }
  if (signal.aborted) return;
  if (!earlyListen) report('Connected, listening for speech');
  const detect = languageSelector(speech?.language);
  let locked,
    live = Boolean(ai?.clinic && ai?.live && geminiSpeech && earlyListen);
  function selectLanguage(text, detected) {
    if (!ai?.clinic) return detect(text, detected);
    if (!locked && /\p{L}/u.test(text)) locked = detect(text, detected);
    return locked || inputLocale;
  }
  const route = failover(log);
  const azureAsk = ask || streamReply;
  let callerTurn = 0,
    replyTurn,
    turnStart,
    replyStart,
    currentReply,
    idleTimer,
    idleStart = 0,
    lastSpoken,
    lastLocale,
    idleVersion = 0;
  function clearIdle() {
    clearTimeout(idleTimer);
    idleVersion++;
    idleStart = 0;
  }
  signal.addEventListener('abort', clearIdle, { once: true });
  function armIdle(reminded = false) {
    if (!clinic || !hangup || signal.aborted || !lastSpoken) return;
    clearTimeout(idleTimer);
    if (!idleStart) idleStart = Date.now();
    const version = idleVersion;
    idleTimer = setTimeout(
      async () => {
        if (signal.aborted || version !== idleVersion) return;
        try {
          if (reminded || Date.now() - idleStart >= 30000) {
            await speakReply(
              lastLocale === 'si-LK'
                ? 'ඔබට සුබ දවසක්!'
                : 'I’ll end the call for now. Thank you for calling.',
              lastLocale,
              true,
            );
            if (!signal.aborted && version === idleVersion) await hangup();
            return;
          }
          const check = lastLocale === 'si-LK' ? 'මාව ඇහෙනවද?' : 'Can you hear me?';
          log('[AI] Silence check');
          try {
            await speakReply(check, lastLocale, true);
          } finally {
            if (version === idleVersion) armIdle(true);
          }
        } catch (e) {
          if (!signal.aborted) log('[AI] Idle reminder failed', e.message);
        }
      },
      reminded ? Math.max(0, 30000 - (Date.now() - idleStart)) : 12000,
    );
  }
  function interrupt(text) {
    if (currentReply && !clinic?.confirming() && text.trim() && process.env.BARGE_IN !== '0')
      currentReply.abort();
  }
  const booking = ai?.clinic ? await import('../extras/hospital/booking.js') : null;
  let replyLocale;
  const clinic = booking?.channelSession(ai.clinic, {
    ...ai,
    onLanguage: speech?.bilingual
      ? (locale) => {
          replyLocale = selectLanguage(locale === 'si-LK' ? 'Sinhala' : 'English', locale);
          inputLocale = replyLocale;
          log('[Language] Caller selected', replyLocale);
          return replyLocale;
        }
      : undefined,
  });
  const submit =
    ai &&
    conversation({
      onIdle: armIdle,
      config: ai,
      language: speech.language,
      signal,
      log,
      emit,
      ask: async (config, messages, signal, delta, language) => {
        replyLocale = undefined;
        replyTurn = callerTurn;
        replyStart = turnStart;
        if (clinic) return clinic.answer(messages.at(-1).content, language, signal);
        const azure = () => { log('[AI] Azure text'); return azureAsk(config, messages, signal, delta); };
        if (!ai.speechToken && !ai.geminiKey) { log('[AI] Azure text: Gemini gateway not configured'); return azure(); }
        return route(
          'text',
          signal,
          15000,
          async (attempt) => {
            const answer = ai.speechToken ? await remoteChat(ai.speechToken, messages, attempt) : await geminiText(ai.geminiKey, messages, attempt);
            log('[AI] Gemini text');
            attempt.throwIfAborted();
            const sinhala = language === 'si-LK';
            if (
              (sinhala && !/[\u0d80-\u0dff]/.test(answer)) ||
              (!sinhala && !/[A-Za-z]/.test(answer))
            )
              throw Error('Language mismatch');
            delta(answer);
            return answer;
          },
          azure,
        );
      },
      speak: async (text, language) => {
        // The caller may have answered while the previous intent was being parsed.
        if (replyTurn !== callerTurn && clinic?.superseded()) return true;
        language = replyLocale || language;
        if (clinic && language === 'si-LK' && clinic.superseded() && !clinic.confirming()) {
          if (!clinic.requestedRepeat() && recentPrompts.filter((p) => p === text).length >= 2) {
            log('[Clinic] Waiting instead of repeating a recent question');
            return true;
          }
          recentPrompts.push(text);
          if (recentPrompts.length > 5) recentPrompts.shift();
        }
        lastSpoken = text;
        lastLocale = language;
        return speakReply(text, language);
      },
    });
  async function speakReply(text, language, idlePrompt = false) {
    const configured = process.env.REPLY_VOICE || process.env.GREETING_VOICE;
    const voice = configured?.startsWith(language + '-')
      ? configured
      : greetingOptions(language, {}).voice;
    const rate = language === 'si-LK' ? sinhalaRate() : Number(process.env.REPLY_RATE ?? 0);
    const turn = new AbortController();
    currentReply = turn;
    const playback = AbortSignal.any([signal, turn.signal]);
    try {
      const synthesisStart = performance.now();
      const azure = () => synthesize(speech, { voice, text, signal: playback, rate });
      const usePool = language === 'si-LK' && hasSinhalaTts();
      const reusable =
        idlePrompt ||
        (clinic
          ? clinic.reusable(text)
          : (process.env.TTS_CACHE_PHRASES || '').split('|').includes(text));
      const pooled =
        usePool && (reusable || geminiSpeech || !clinic)
          ? await remoteSinhalaTts(
              text,
              playback,
              idlePrompt || geminiSpeech || !clinic ? undefined : replyStart,
              !reusable,
              Boolean(geminiSpeech || (!clinic && !reusable)),
            )
          : null;
      playback.throwIfAborted();
      if (usePool && !pooled)
        log(
          '[TTS] Fallback reason',
          reusable || geminiSpeech ? 'Gemini unavailable or late' : 'private or unlisted prompt',
        );
      if (usePool)
        log(
          '[TTS]',
          pooled ? (pooled.stream ? 'Gemini stream' : 'Gemini cached') : 'Azure Sinhala',
        );
      const pcm =
        pooled ||
        (language === 'si-LK' && ai?.geminiKey && !usePool && !(clinic && !reusable)
          ? await route(
              language === 'si-LK' ? 'voice-si' : 'voice',
              playback,
              language === 'si-LK' ? 8000 : 4000,
              (attempt) => geminiVoice(ai.geminiKey, text, language, attempt),
              azure,
            )
          : await azure());
      playback.throwIfAborted();
      log('[TIMING] synthesis-ms', Math.round(performance.now() - synthesisStart));
      if (!idlePrompt) clinic?.playing();
      if (usePool && clinic && reusable) {
        for (const phrase of clinic.nextPhrases()) void warmSinhala(phrase);
      }
      if (!idlePrompt && replyStart != null)
        log('[TIMING] transcript-to-playback-ms', Math.round(performance.now() - replyStart));
      await play(pcm, playback);
      if (!idlePrompt) clinic?.played();
      const ending = () =>
        replyTurn === callerTurn &&
        (clinic ? clinic.shouldHangup(text) : text.trim() === farewell(language));
      if (hangup && ending() && process.env.AUTO_HANGUP !== '0') {
        await delay(500, undefined, { signal: playback });
        if (ending()) {
          lastSpoken = undefined;
          await hangup();
        }
      }
      return false;
    } catch (error) {
      if (!turn.signal.aborted || signal.aborted) throw error;
      log('[AI] Paused for caller');
      return true;
    } finally {
      clinic?.stopped();
      currentReply = undefined;
    }
  }
  if (clinic) {
    lastLocale = speech.language;
    lastSpoken = lastLocale === 'si-LK' ? 'ඔබට සහාය වන්නේ කෙසේද?' : 'How can I help you?';
    if (!earlyListen) armIdle();
  }
  if (earlyListen) {
    void greet(AbortSignal.any([signal, welcome.signal]))
      .catch((error) => {
        if (!signal.aborted && !welcome.signal.aborted)
          log('[CALL] Greeting failed', error.message);
      })
      .finally(() => {
        if (signal.aborted || callerTurn) return;
        report('Connected, listening for speech');
        if (!live) armIdle();
      });
  }
  let recovery;
  if (live) {
    report('Connected, starting Gemini Live');
    try {
      recovery = await connectLive({
        prepared: preparedLive,
        signal,
        token: geminiSpeech,
        emit,
        log,
        onSpeech() {
          welcome.abort();
          clearIdle();
          currentReply?.abort();
          clinic.received();
          callerTurn++;
        },
        async onTurn(args, stop) {
          const { text, language, intent, doctor, date, time, name, period } = args;
          inputLocale = selectLanguage(language === 'si-LK' ? 'Sinhala' : 'English', language);
          lastLocale = inputLocale;
          emit('user', text);
          log('[USER]', text);
          report('Connected, Gemini Live ' + inputLocale);
          const fields = { intent, doctor, date, time, name, period };
          for (const item of Object.values(fields))
            if (item != null && (typeof item !== 'string' || item.length > 120))
              throw Error('Invalid clinic field');
          replyTurn = callerTurn;
          // Independently check consent using the existing interpreter before writing.
          const reply = await clinic.answer(
            text,
            inputLocale,
            stop,
            intent === 'confirm' ? undefined : fields,
          );
          stop.throwIfAborted();
          if (replyTurn !== callerTurn) return { localPlayback: true };
          log('[AI]', reply);
          emit('reply', reply);
          lastSpoken = reply;
          const localPlayback = clinic.confirming() || clinic.shouldHangup(reply);
          if (localPlayback) await speakReply(reply, inputLocale);
          return { language: inputLocale, reply, localPlayback };
        },
      });
    } catch (error) {
      log('[LIVE] Unavailable', error.name);
    }
    live = false;
    if (signal.aborted) return;
    log('[LIVE] Using standard speech pipeline');
    report('Connected, listening for speech');
    if (recovery?.reply) {
      void speakReply(recovery.reply, inputLocale)
        .catch(() => {})
        .finally(() => armIdle());
    } else armIdle();
  }
  await keepListening({
    signal,
    recognize: (signal) =>
      (geminiSpeech && recognize === transcribe ? listenTurns : recognize)({
        ...speech,
        token: geminiSpeech,
        takePending: () => {
          const audio = recovery?.audio;
          recovery = undefined;
          return audio;
        },
        locale: () => inputLocale,
        speaking: () => Boolean(currentReply),
        onSpeech: () => {
          clearIdle();
          if (earlyListen) welcome.abort();
          // Wait for recognized speech before interrupting fallback playback.
        },
        onMiss: () => {
          log('[STT] No recognizable speech');
          if (!currentReply && !missed && !signal.aborted) {
            missed = true;
            void speakReply(
              inputLocale === 'si-LK'
                ? 'මට පැහැදිලිව ඇහුණේ නැහැ. හෙමින් කියන්න පුළුවන්ද?'
                : 'I missed that. Could you speak a little slower?',
              inputLocale,
              true,
            )
              .catch(() => {})
              .finally(() => armIdle(true));
          } else armIdle(true);
        },
        signal,
        phrases: booking ? [...booking.clinicPhrases, 'Sinhala', 'English', 'සිංහල', 'ඉංග්‍රීසි'] : [],
        onPartial: ai
          ? (text) => {
              if (!signal.aborted) {
                if (earlyListen && text.trim()) welcome.abort();
                interrupt(text);
                emit('partial', text);
              }
            }
          : undefined,
        onText: (text, detected) => {
          if (signal.aborted || !text.trim()) return;
          if (earlyListen && !callerTurn) {
            welcome.abort();
            report('Connected, listening for speech');
          }
          clearIdle();
          missed = false;
          turnStart = performance.now();
          callerTurn++;
          clinic?.received();
          interrupt(text);
          log('[USER]', text);
          emit('user', text);
          if (submit) {
            const language = speech.bilingual ? selectLanguage(text, detected) : speech.language;
            if (speech.bilingual) log('[Language]', detected || 'unknown', '→', language);
            inputLocale = language;
            void submit(text, language);
          }
        },
      }),
    onError: (error) => console.error('[STT] Retrying', error.message),
  });
}
