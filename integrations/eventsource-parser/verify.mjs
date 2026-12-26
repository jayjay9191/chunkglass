import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { check, readReplay, splitAtCuts, bytes } from '../../chunkglass.mjs';
import parse from './adapter.mjs';

const stream = '\uFEFF: ready\r\nid: 7\r\nevent: delta\r\ndata: 杭州\r\ndata: 🐋\r\n\r\n' +
  'data: same\r\ndata: again\r\n\r\ndata: same\r\ndata: again\r\n\r\ndata: [DONE]\r\n\r\n';
const expected = ['杭州\n🐋', 'same\nagain', 'same\nagain', '[DONE]'];
const report = await check(stream, parse, { expected });
assert.equal(report.exhaustiveSingleCuts, true);
assert.equal(report.bytewise, true);
assert.deepEqual(report.failures, []);
console.log('Passed', report.singleCuts, 'single splits and a bytewise delivery');

// Only the first BOM is a signature. Two must not turn a malformed field into data.
const doubleBOM = '\uFEFF\uFEFFdata: ignore\n\ndata: keep\n\n';
assert.deepEqual(parse([bytes(doubleBOM)]), ['keep']);
assert.deepEqual(parse(splitAtCuts(bytes(doubleBOM), [1, 3, 5])), ['keep']);

for (const name of ['byte-22', 'recorded', 'repeated']) {
  const file = new URL('../../examples/' + name + '.json', import.meta.url);
  const saved = readReplay(await readFile(file));
  const input = bytes(saved.stream);
  const parts = splitAtCuts(input, saved.cuts ?? [saved.cut]);
  const payloads = name === 'repeated'
    ? ['{"text":"same"}', '{"text":"same"}', '[DONE]']
    : ['{"text":"Hello"}', '{"text":" 🐋"}', '[DONE]'];
  assert.deepEqual(parse([input]), payloads);
  assert.deepEqual(parse(parts), payloads);
  console.log(name, parts.map(chunk => chunk.length), 'passed');
}
