import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WhatsAppVoice from '../src/whatsapp.js';
import { openAIConfig } from '../src/assistant.js';
import { monitorCalls } from '../src/calls.js';
import { greetingOptions, playGreeting, synthesizeGreeting } from '../src/greeting.js';
import { terminalQR, watchLink } from './qr.js';
import { openDashboard } from './web.js';

export { WhatsAppVoice, WhatsAppVoice as default };

function settings(options) {
  const { qr = 'terminal', speech, ai, languages = ['si-LK', 'en-US'] } = options;
  if (!['terminal', 'custom', 'web'].includes(qr)) throw Error('Invalid QR mode');
  if (qr === 'terminal' && !process.stdout.isTTY)
    throw Error('Terminal QR requires an interactive terminal. Choose web or custom for services.');
  if (qr === 'web' && !options.dashboard?.password?.trim())
    throw Error('Web mode requires dashboard.password');
  if (!languages.length || languages.some(l => !['si-LK','en-US'].includes(l)))
    throw Error('Supported languages are si-LK and en-US');
  if ((ai || options.greeting) && !speech) throw Error('Configure speech for spoken replies');
  if (speech && (!speech.key || !/^[a-z0-9]+$/.test(speech.region || '') ||
      (speech.provider && speech.provider !== 'azure'))) throw Error('Invalid Azure speech settings');
  if (ai && typeof ai !== 'function' && ai.provider !== 'azure')
    throw Error('Use Azure AI or an async reply function');
  const model = typeof ai === 'function' ? {} : ai && openAIConfig({
    AZURE_OPENAI_API_KEY: ai.key, AZURE_OPENAI_ENDPOINT: ai.endpoint,
    AZURE_OPENAI_DEPLOYMENT: ai.model,
  });
  return {
    qr,
    speech: speech && { ...speech, language: languages[0], bilingual: new Set(languages).size > 1 },
    ai: model && { ...model, instructions: options.instructions, autoHangup: options.autoHangup,
      geminiKey: ai.geminiKey },
  };
}

export class WhResponse extends EventEmitter {
  #options;
  #session;
  constructor(options = {}) {
    super();
    this.#options = options;
  }

  get dashboardUrl() { return this.#session?.web?.url; }

  async start() {
    if (this.#session) throw Error('Already started');
    const options = this.#options;
    const { qr, speech, ai } = settings(options);
    const profile = resolve(options.profile || './profile');
    const calls = options.autoAnswer ?? Boolean(speech);
    const monitor = calls || this.listenerCount('incomingCall') > 0;
    const env = {};
    for (const key of ['HOME','PATH','LANG','DISPLAY','XAUTHORITY','XDG_RUNTIME_DIR',
      'PULSE_SERVER','PULSE_COOKIE','DBUS_SESSION_BUS_ADDRESS','TMPDIR'])
      if (process.env[key]) env[key] = process.env[key];
    if (monitor) Object.assign(env, { PULSE_SINK: 'wa_out', PULSE_SOURCE: 'wa_input' });
    const client = new WhatsAppVoice({ profile, headless: options.headless ?? !env.DISPLAY, env });
    const controller = new AbortController();
    const { signal } = controller;
    const session = this.#session = { client, controller, status: 'Starting', linked: false };
    const fail = error => {
      if (signal.aborted) return;
      void this.stop();
      this.emit('error', error);
    };
    try {
      await mkdir(profile, { recursive: true, mode: 0o700 });
      if (qr === 'web') {
        session.web = await openDashboard(options.dashboard, session);
        this.emit('dashboard', session.web.url);
      }
      signal.throwIfAborted();
      if (monitor) {
        const script = fileURLToPath(new URL('../scripts/setup-audio.sh', import.meta.url));
        await promisify(execFile)('bash', [script, 'true'], { signal, timeout: 20000, env });
      }
      const greeting = options.greeting && await synthesizeGreeting(speech, {
        ...greetingOptions(speech.language, {}), text: options.greeting, signal,
      });
      signal.throwIfAborted();
      await client.connect();
      signal.throwIfAborted();
      client.context.once('close', () => fail(Error('Browser closed')));
      const update = async (linked, image) => {
        const wasLinked = session.linked;
        session.linked = linked;
        session.image = image;
        if (linked) this.emit('connected');
        else {
          if (wasLinked) this.emit('disconnected');
          if (image && qr === 'terminal') await terminalQR(image);
          if (image && qr === 'custom') this.emit('qr', Buffer.from(image));
          if (!image && qr === 'custom') this.emit('qrCleared');
        }
      };
      watchLink(client.page, signal, update).catch(fail);
      if (monitor) this.#monitor(session, calls, { speech, ai, greeting }).catch(fail);
      return this;
    } catch (error) {
      session.web?.close();
      await client.close().catch(() => {});
      if (this.#session === session) this.#session = undefined;
      throw error;
    }
  }

  async #monitor(session, auto, config) {
    const options = this.#options;
    let current;
    const events = { user: 'transcript', reply: 'response', partial: 'partial' };
    await monitorCalls(session.client.page, {
      ...config,
      report: status => {
        if (session.status === status) return;
        session.status = status;
        this.emit('status', status);
      },
      onRing: accept => {
        if (auto) accept();
        this.emit('incomingCall', { answer: accept });
      },
      onActive: signal => {
        let queue = Promise.resolve();
        current = {
          signal,
          speak(text, language = config.speech?.language) {
            if (!config.speech) throw Error('Configure speech to use speak()');
            queue = queue.then(async () => {
              signal.throwIfAborted();
              const audio = await synthesizeGreeting(config.speech, {
                ...greetingOptions(language, {}), text, signal,
              });
              await playGreeting(audio, signal);
            });
            return queue;
          },
        };
        this.emit('call', current);
      },
      ask: typeof options.ai === 'function' ? async (_, messages, signal, delta, language) => {
        const result = await options.ai({ text: messages.at(-1).content, language, messages, signal });
        signal.throwIfAborted();
        if (typeof result !== 'string' || !result.trim()) throw Error('Expected a spoken reply');
        delta(result);
        return result;
      } : undefined,
      emit: (type, text) => {
        session.web?.send(type, text);
        if (type === 'end') {
          current = undefined;
          this.emit('callEnded');
        } else if (events[type]) this.emit(events[type], { text, call: current });
      },
    });
  }

  async stop() {
    const session = this.#session;
    if (!session) return;
    session.controller.abort();
    session.web?.close();
    try { await session.client.close(); }
    finally { this.#session = undefined; }
  }
}
