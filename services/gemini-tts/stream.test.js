import test from 'node:test';
import assert from 'node:assert/strict';
import { readSpeech } from './stream.js';
const audio = 'data: {"event_type":"step.delta","delta":{"type":"audio","data":"AQI="}}\n\n';
const end = 'data: {"event_type":"interaction.completed","interaction":{"status":"completed"}}\n\n';
test('forwards split SSE frames and requires completion', async () => {
  const parts = [];
  const body = new Response(new Blob([audio + audio + end]).stream()).body;
  await readSpeech(body, b => parts.push(...b));
  assert.deepEqual(parts,[1,2,1,2]);
  await assert.rejects(readSpeech(new Response(audio).body, () => {}));
  await assert.rejects(readSpeech(new Response(end).body, () => {}));
});
