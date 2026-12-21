export const models = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

export function speechBody(model, text) {
  return JSON.stringify({
    model, stream: true, store: false,
    input: [{ type: 'user_input', content: [{ type: 'text', text,
      annotations: [{ type: 'speech_metadata', style: 'Speak clearly in natural Sri Lankan Sinhala, warm and unhurried.' }],
    }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice: 'Kore' }] },
  });
}

export async function readSpeech(body, push) {
  let pending = '', complete = false, size = 0;
  for await (const data of body.pipeThrough(new TextDecoderStream())) {
    pending += data;
    if (pending.length > 12_000_000) throw Error('Oversized event');
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') continue;
      const { event_type, delta, interaction, error } = JSON.parse(raw);
      if (event_type !== 'step.delta') console.log('[TTS] Event', event_type, interaction?.status);
      if (error || event_type === 'error') throw Error('Synthesis failed');
      if (event_type === 'interaction.complete') {
        complete = interaction?.status === 'completed';
      }
      if (event_type !== 'step.delta' || delta?.type !== 'audio' || !delta.data) continue;
      const pcm = Buffer.from(delta.data, 'base64');
      size += pcm.length;
      if (complete || !pcm.length || pcm.length % 2 || size > 8 * 1024 * 1024 ||
          pcm.toString('ascii',0,4) === 'RIFF') throw Error('Invalid PCM');
      push(pcm);
    }
  }
  if (!complete || !size) throw Error('Incomplete synthesis');
}
