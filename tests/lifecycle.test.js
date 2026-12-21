import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepListening } from '../src/lifecycle.js';
test('recognition restarts after error and normal stop until call abort', async () => {
  const c = new AbortController();
  let attempts = 0,
    errors = 0;
  await keepListening({
    signal: c.signal,
    retryMs: 1,
    onError: () => errors++,
    recognize: async () => {
      attempts++;
      if (attempts === 1) throw Error('temporary');
      if (attempts === 3) c.abort();
    },
  });
  assert.equal(attempts, 3);
  assert.equal(errors, 1);
});
test('already ended call never starts recognition', async () => {
  const c = new AbortController();
  c.abort();
  await keepListening({ signal: c.signal, recognize: () => assert.fail('unexpected recognition') });
});
