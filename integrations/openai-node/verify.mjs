import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { adapters, check, readReplay } from '../../chunkglass.mjs';
import parse from './adapter.mjs';

const { stream, cuts, model } = readReplay(await readFile(new URL('./chat.json', import.meta.url)));

// Check what the SDK returned, not just agreement with its whole-input result.
const common = { id: 'chatcmpl-local', object: 'chat.completion.chunk', created: 0, model: 'example' };
const choice = (delta, finish_reason = null) => ({
  ...common, choices: [{ index: 0, delta, finish_reason }], usage: null,
});
const expected = [
  choice({ role: 'assistant', content: '' }),
  choice({ content: '哈🐋' }),
  choice({ content: '哈🐋' }),
  choice({}, 'stop'),
  { ...common, choices: [], usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 } },
].map(event => JSON.stringify(event));

// The intentionally faulty Chunkglass demo counts [DONE] as data and drops one of two identical reads.
// The SDK consumes [DONE] and must keep both deltas, even across separate reads.
const demo = await check(stream, adapters[model], { cuts, expected: [...expected, '[DONE]'] });
assert.deepEqual(demo.failures, [{ cut: 'recorded', index: 2, kind: 'missing' }]);
const recorded = await check(stream, parse, { cuts, expected });
assert.deepEqual(recorded.failures, []);
console.log('Recorded delivery: the faulty Chunkglass demo dropped event 3. The OpenAI SDK kept all five JSON events.');

for (const [label, input] of [['LF', stream], ['CRLF', stream.replaceAll('\n', '\r\n')]]) {
  const report = await check(input, parse, { expected });
  assert.equal(report.exhaustiveSingleCuts, true);
  assert.equal(report.bytewise, true);
  assert.deepEqual(report.failures, []);
  console.log(label, 'passed', report.singleCuts, 'single splits and a bytewise delivery');
}
