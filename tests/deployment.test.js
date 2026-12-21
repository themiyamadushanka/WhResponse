import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passed } from '../deploy/check.mjs';

test('only a successful push test of the exact low-memory commit can deploy', () => {
  const run = {
    head_sha: 'abc', event: 'push', head_branch: 'low-memory-1gb',
    head_repository: { full_name: 'themiyamadushanka/WhResponse' },
    path: '.github/workflows/low-memory.yml', status: 'completed', conclusion: 'success'
  };
  assert.ok(passed([run], 'abc'));
  assert.equal(passed([], 'abc'), false);
  for (const change of [{head_sha:'old'}, {event:'pull_request'}, {head_branch:'main'},
    {head_repository:null}, {path:'other'}, {status:'queued'}, {conclusion:'failure'}]) {
    assert.equal(passed([{...run,...change}], 'abc'), false);
  }
});
