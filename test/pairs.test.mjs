import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { adapters, check, repeated } from '../chunkglass.mjs';

test('discovers the three-read loss without being given either cut', async () => {
  const raw = await readFile(new URL('../examples/repeated.sse', import.meta.url));
  const parse = (await import('../examples/dedupe.mjs')).default;
  assert.equal(raw.toString(), repeated.stream);
  const single = await check(raw, parse);
  assert.equal(single.singleCuts, 59);
  assert.equal(single.bytewise, true);
  assert.deepEqual(single.failures, []);
  const found = await check(raw, parse, { pairs: true });
  assert.equal(found.pairs.total, 1711);
  assert.equal(found.failures.length, 1);
  assert.deepEqual(found.failures[0], { cut: [23,46], kind: 'missing', index: 1 });
  const replay = await check(raw, parse, { cuts: found.failures[0].cut });
  assert.equal(replay.failures[0].kind, 'missing');
  assert.equal(replay.failures[0].index, 1);
  assert.equal((await check(raw, adapters.buffered, { pairs: true })).pairs.tried, 1711);
});

test('every three-part byte delivery is tried exactly once, even across UTF-8', async () => {
  const buf = Buffer.from('杭州🐋');
  const seen = new Set();
  const report = await check(buf, async chunks => {
    if (chunks.length > 1) seen.add(chunks.map(c=>c.length).join(','));
    const result = Buffer.concat(chunks).toString();
    chunks.forEach(c=>c.fill(255));
    return [result];
  }, { pairs: true });
  assert.deepEqual(report.pairs, { tried: 36, total: 36 });
  assert.deepEqual(report.failures, []);
  assert.equal(report.singleCuts, 0);
  assert.equal(report.bytewise, false);
  assert.equal(seen.size, 36);
  for (let a=1;a<9;a++) for (let b=1;b<10-a;b++) assert.ok(seen.has([a,b,10-a-b].join(',')));
  assert.equal(buf.toString(), '杭州🐋');
});

test('stops at the first counterexample, including exceptions and invalid results', async () => {
  for (const kind of ['changed','threw','invalid']) {
    let calls = 0;
    const report = await check('abcde', chunks => {
      calls++;
      if (chunks.length===1) return ['a'];
      if (kind==='invalid') return false;
      if (kind==='threw') throw Error('SECRET');
      return ['SECRET'];
    }, { pairs: true });
    assert.equal(calls, 2);
    assert.equal(report.failures[0].kind, kind);
    assert.deepEqual(report.failures[0].cut, [1,2]);
    assert.deepEqual(report.pairs, { tried: 1, total: 6 });
    assert.doesNotMatch(JSON.stringify(report), /SECRET/);
  }
  const whole = await check('abc', () => ['x'], {pairs:true, expected:['y']});
  assert.equal(whole.failures[0].cut, 'whole');
  assert.equal(whole.pairs.tried, 0);
});

test('pair mode is bounded and cannot silently override other delivery modes', async () => {
  for (const options of [{cut:1},{cuts:[1,2]},{limit:2},{bytewise:false},{minimize:true}]) {
    await assert.rejects(check('abc',()=>['x'],{pairs:true,...options}), RangeError);
  }
  await assert.rejects(check('abc',()=>['x'],{pairs:'true'}), RangeError);
  for(const n of [2,1025]) await assert.rejects(check('a'.repeat(n),()=>['x'],{pairs:true}), RangeError);
  const report = await check('a'.repeat(1024),chunks=>[String(chunks.length)],{pairs:true});
  assert.deepEqual(report.pairs,{tried:1,total:522753});
  assert.deepEqual((await check('abc',()=>['x'],{pairs:true})).pairs,{tried:1,total:1});
});

function run(...args) {
  const r=spawnSync(process.execPath, ['cli.mjs',...args,'examples/dedupe.mjs','examples/repeated.sse'],
    {cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:15000});
  assert.ifError(r.error);
  return r;
}
test('CLI prints a replay command and keeps pair JSON free of parser output', () => {
  assert.equal(run().status,0);
  const found=run('--pairs');
  assert.equal(found.status,1);
  assert.match(found.stdout,/--cuts 23,46/);
  assert.match(found.stdout,/missing.*event 2/);
  const json=JSON.parse(run('--pairs','--json').stdout);
  assert.deepEqual(json.failures,[{cut:[23,46],kind:'missing'}]);
  assert.equal(json.pairs.total,1711);
  assert.equal(run('--cuts',json.failures[0].cut.join(',')).status,1);
  for(const bad of [['--pairs'],['--limit','1'],['--cut','2'],['--cuts','2,3'],['--minimize']]){
    assert.equal(run('--pairs',...bad).status,2);
    assert.equal(run(...bad,'--pairs').status,2);
  }
});
