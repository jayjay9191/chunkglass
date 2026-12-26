import test from 'node:test';
import assert from 'node:assert/strict';
import { adapters, check, dataFrames, offsets, samples, splitAt } from '../chunkglass.mjs';

test('SSE data dispatches at empty lines and preserves identical events', () => {
  assert.deepEqual(dataFrames(samples.multi), ['one\ntwo', 'one\ntwo']);
  assert.deepEqual(dataFrames('data\r\rdata:  x\r\rdata: incomplete\n'), ['', ' x']);
  assert.deepEqual(dataFrames(': ping\n\nevent: update\nid: 5\n\ndata: unfinished'), []);
});

test('only one BOM at the beginning of the stream is stripped', async () => {
  const bom = '\uFEFF';
  const input = 'data: first\n\n' + bom + 'data: ignored\n\ndata: ' + bom + 'last\n\n';
  for (const prefix of ['', bom, bom + bom]) {
    const expected = prefix.length === 2 ? [bom + 'last'] : ['first', bom + 'last'];
    assert.deepEqual(dataFrames(prefix + input), expected);
    for (const parse of [adapters.buffered, adapters.eager]) {
      const result = await check(prefix + input, parse, { expected });
      assert.deepEqual(result.failures, []);
    }
  }
  const split = [Buffer.from('data: '), Buffer.from(bom + 'inside\n\n')];
  assert.deepEqual(adapters.lossy(split), [bom + 'inside']);
  const frames = [Buffer.from(bom + 'data: first\n\n'), Buffer.from(bom + 'data: ignored\n\n')];
  assert.deepEqual(adapters.reset(frames), ['first']);
});

test('eager respects every complete SSE boundary, including a bare CR', async () => {
  for (const sep of ['\n\n', '\n\r', '\n\r\n', '\r\r', '\r\r\n', '\r\n\r', '\r\n\n', '\r\n\r\n']) {
    for (const value of ['1', 'plain text', '{"text":"鲸🐋"}']) {
      const frame = 'data: ' + value + sep;
      const report = await check(frame + frame, adapters.eager, {
        expected: [value, value], cut: Buffer.byteLength(frame),
      });
      assert.deepEqual(report.failures, [], JSON.stringify({ sep, value }));
    }
  }
  // One CRLF is a single newline, even when a second full event follows.
  const input = 'data: one\r\ndata: two\r\n\r\n';
  assert.deepEqual(adapters.eager([Buffer.from(input)]), ['one\ntwo']);
});

test('eager handles dense streams and bounds speculative output for long numbers', () => {
  const dense = Buffer.from('data:1\n\n'.repeat(8192));
  assert.equal(dense.length, 65536);
  assert.deepEqual(adapters.eager([dense]), Array(8192).fill('1'));
  const digits = '9'.repeat(65528);
  const object = '{"x":' + '9'.repeat(65522) + '}';
  for (const [value, prefix] of [[digits, '9'], [object, object]]) {
    const chunks = Array.from(Buffer.from('data: ' + value + '\n\n'), b => Uint8Array.of(b));
    // The number is valid after one digit. The object only becomes valid near EOF.
    assert.deepEqual(adapters.eager(chunks), [prefix, value]);
  }
});

test('check compares complete events independently of delivery', async () => {
  for (const [name, sample] of Object.entries(samples)) {
    const result = await check(sample, adapters.buffered, { expected: dataFrames(sample) });
    assert.deepEqual(result.failures, [], name);
    assert.equal(result.singleCuts, Buffer.byteLength(sample) - 1);
    assert.equal(result.exhaustiveSingleCuts, true);
    assert.equal(result.bytewise, true);
  }
});

test('splits after JSON but before the blank line replay a token twice', async () => {
  const line = 'data: {"text":"鲸🐋"}';
  const input = (line + '\n\n').repeat(2);
  const end = Buffer.byteLength(line);
  const r = await check(input, adapters.eager);
  assert.equal(r.events, 2);
  assert.deepEqual(r.failures.map(f => f.cut), [end, end + 1, end * 2 + 2, end * 2 + 3, 'bytewise']);
  assert(r.failures.every(f => f.kind === 'extra'));
});

test('UTF-8 splits are byte offsets and replay only the selected schedule', async () => {
  const input = 'data: 🐋\n\n';
  const result = await check(input, adapters.lossy);
  assert.deepEqual(result.failures.map(f => f.cut), [7, 8, 9, 'bytewise']);
  assert(result.failures.every(f => f.kind === 'changed'));
  for (const failure of result.failures) {
    const seen = [];
    const replay = await check(input, async parts => {
      seen.push(parts.map(p => p.length));
      return adapters.lossy(parts);
    }, { cut: failure.cut });
    assert.deepEqual(replay.failures, [failure]);
    const size = Buffer.byteLength(input);
    const cut = failure.cut;
    assert.deepEqual(seen, [[size], cut === 'bytewise' ? Array(size).fill(1) : [cut, size - cut]]);
  }
});

test('a supplied oracle catches even a consistently wrong parser', async () => {
  const report = await check('abc', () => ['one'], { expected: ['one', 'two'], bytewise: false });
  assert.deepEqual(report.failures, ['whole', 1, 2].map(cut => ({ cut, kind: 'missing', index: 1 })));
});

test('sampling is deterministic, bounded, and honest about coverage', async () => {
  assert.deepEqual(offsets(2), [1]);
  assert.deepEqual(offsets(10, 1), [5]);
  assert.deepEqual(offsets(10, 3), [1, 5, 9]);
  const result = await check(Buffer.alloc(65536), () => ['ok'], { limit: 3, bytewise: false });
  assert.equal(result.singleCuts, 3);
  assert.equal(result.exhaustiveSingleCuts, false);
  assert.equal(result.bytewise, false);
});

test('a parser cannot corrupt future schedules by mutating input or reusing its output', async () => {
  const input = Buffer.from('abcdef');
  const reused = [];
  const result = await check(input, chunks => {
    reused[0] = Buffer.concat(chunks).toString();
    if (chunks.length === 2 && chunks[0].length === 1) reused[0] += 'x';
    for (const c of chunks) c.fill(0);
    return reused;
  });
  assert.equal(input.toString(), 'abcdef');
  assert.deepEqual(result.failures, [{ cut: 1, kind: 'changed', index: 0 }]);
});

test('throwing and invalid outputs are localized and do not stop later trials', async () => {
  const result = await check('abcd', async chunks => {
    if (chunks.length !== 2) return ['original'];
    if (chunks[0].length === 1) throw Error('private');
    if (chunks[0].length === 2) return Array(1);
    return [];
  });
  assert.deepEqual(result.failures, [
    { cut: 1, kind: 'threw' }, { cut: 2, kind: 'invalid' }, { cut: 3, kind: 'missing', index: 0 },
  ]);
});

test('rejects empty or invalid baselines, invalid sample sizes and impossible cuts', async () => {
  for (const invalid of [[], [0], Array(1), 'string', undefined]) {
    await assert.rejects(check('abc', () => invalid));
  }
  for (const input of ['', 'a', Buffer.alloc(65537)]) {
    await assert.rejects(check(input, () => ['ok']), RangeError);
  }
  for (const cut of [0, -1, 1.5, 3, '2', Infinity]) {
    assert.throws(() => splitAt(Buffer.from('abc'), cut), RangeError);
    await assert.rejects(check('abc', () => ['ok'], { cut }), RangeError);
  }
  for (const limit of [0, -1, 1.5, Infinity]) assert.throws(() => offsets(10, limit), RangeError);
});
