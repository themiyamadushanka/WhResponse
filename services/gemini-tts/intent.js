// Separate concurrency and quota cooldowns from the audio endpoint.
// Never log, coalesce or cache conversation text.
export function interpreter(keys) {
  const blocked = keys.map(() => 0);
  let cursor = 0,
    running = 0;
  return async function intent(req, res, json) {
    if (running >= 4) return json(res, 503, 'busy');
    running++;
    const cancel = new AbortController();
    res.once('close', () => cancel.abort());
    try {
      const parts = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 65536) return json(res, 413, 'context_too_large');
        parts.push(chunk);
      }
      const { prompt, context, text } = JSON.parse(Buffer.concat(parts));
      if (
        ![prompt, context, text].every((value) => typeof value === 'string' && value.trim()) ||
        !prompt.startsWith('You are the intent interpreter for a bilingual hospital')
      )
        return json(res, 400, 'invalid_turn');
      const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(5000)]);
      for (let n = 0; n < keys.length; n++) {
        const i = cursor++ % keys.length;
        if (blocked[i] > Date.now()) continue;
        const response = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
          {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': keys[i] },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: prompt }] },
              contents: [{ role: 'user', parts: [{ text: context }, { text }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                maxOutputTokens: 512,
                thinkingConfig: { thinkingLevel: 'MINIMAL' },
              },
            }),
          },
        );
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status !== 429) return json(res, 502, 'gemini_http_' + response.status);
          blocked[i] =
            Date.now() + 1000 * Math.max(1, Number(response.headers.get('retry-after')) || 60);
          continue;
        }
        const candidate = (await response.json()).candidates?.[0];
        if (candidate?.finishReason !== 'STOP') return json(res, 502, 'incomplete');
        const decision = JSON.parse(
          candidate.content.parts
            .filter((p) => !p.thought)
            .map((p) => p.text)
            .join(''),
        );
        if (!decision?.intent) return json(res, 502, 'invalid_intent');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(decision));
      }
      return json(res, 429, 'rate_limited');
    } catch {
      if (!res.destroyed) json(res, 502, 'intent_unavailable');
    } finally {
      running--;
    }
  };
}
