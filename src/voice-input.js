import { spawn } from 'node:child_process';

export function wave(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(pcm.length + 36, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// 20 ms frames. Keep 240 ms before onset so short words retain their consonants.
export function segment(start, send, { speaking = () => false } = {}) {
  let tail = Buffer.alloc(0),
    frames = [],
    active = false,
    voiced = 0,
    quiet = 0,
    floor = 45;
  return (chunk) => {
    const buf = Buffer.concat([tail, chunk]);
    let i = 0;
    for (; i + 640 <= buf.length; i += 640) {
      const frame = buf.subarray(i, i + 640);
      let sum = 0;
      for (let j = 0; j < 640; j += 2) sum += frame.readInt16LE(j) ** 2;
      const rms = Math.sqrt(sum / 320);
      const playing = speaking();
      const loud = rms > Math.max(playing ? 450 : 180, floor * (playing ? 4 : 3));
      frames.push(frame);
      if (!active) {
        if (!loud) floor = Math.min(400, floor * 0.97 + rms * 0.03);
        if (frames.length > 12) frames.shift();
        voiced = loud ? voiced + 1 : 0;
        if (voiced < (playing ? 12 : 6)) continue;
        active = true;
        start();
      }
      quiet = loud ? 0 : quiet + 1;
      if (quiet >= 26 || frames.length >= 750) {
        send(wave(Buffer.concat(frames)));
        frames = [];
        active = false;
        voiced = quiet = 0;
      }
    }
    tail = buf.subarray(i);
  };
}

export async function decodeTurn(body, { token, key, region, signal, locale }, request = fetch) {
  const lang = locale();
  if (lang !== 'en-US') {
    try {
      const res = await request('https://whresponse-gemini-tts.onrender.com/transcribe', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'audio/wav' },
        body,
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw Error('HTTP ' + res.status);
      }
      const result = await res.json();
      if (
        typeof result.text !== 'string' ||
        !result.text.trim() ||
        !['si-LK', 'en-US'].includes(result.language)
      )
        throw Error('No match');
      console.log('[STT] Gemini', result.language);
      return result;
    } catch (e) {
      signal.throwIfAborted();
      console.warn('[STT] Gemini unavailable, retrying same audio with Azure', e.name);
    }
  }
  if (!/^[a-z0-9]+$/.test(region)) throw Error('Invalid speech region');
  const res = await request(
    'https://' +
      region +
      '.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=' +
      lang,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
      },
      body,
    },
  );
  if (!res.ok) {
    await res.body?.cancel();
    throw Error('Azure STT HTTP ' + res.status);
  }
  const data = await res.json();
  console.log('[STT] Azure', lang);
  return { text: data.RecognitionStatus === 'Success' ? data.DisplayText : '', language: lang };
}

export async function listenTurns(options) {
  const { signal, source = 'wa_out.monitor', onSpeech, onText, onMiss } = options;
  const child = spawn('parec', [
    '--raw',
    '--rate=16000',
    '--channels=1',
    '--format=s16le',
    '--latency-msec=60',
    '--device=' + source,
  ]);
  const local = new AbortController();
  const stop = AbortSignal.any([signal, local.signal]);
  let queue = Promise.resolve(),
    count = 0;
  const enqueue = (body) => {
    if (count >= 4) {
      console.warn('[STT] Backlog full');
      return;
    }
    count++;
    queue = queue
      .then(async () => {
        if (stop.aborted) return;
        const result = await decodeTurn(body, { ...options, signal: stop });
        if (stop.aborted) return;
        if (result.text?.trim()) onText(result.text, result.language);
        else onMiss();
      })
      .catch(() => {
        if (!stop.aborted) onMiss();
      })
      .finally(() => {
        count--;
      });
  };
  const feed = segment(onSpeech, enqueue, { speaking: options.speaking });
  const pending = options.takePending?.();
  if (pending) enqueue(pending);
  const close = () => child.kill();
  signal.addEventListener('abort', close, { once: true });
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', () =>
        signal.aborted ? resolve() : reject(Error('Audio capture ended')),
      );
      child.stdout.on('data', feed);
      child.stdout.once('error', reject);
    });
  } finally {
    local.abort();
    signal.removeEventListener('abort', close);
    close();
  }
}
