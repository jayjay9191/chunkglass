import test from 'node:test';
import assert from 'node:assert/strict';
import {check, adapters, recorded, repeated, bytes, splitAtCuts} from '../chunkglass.mjs';

test('seven reads reduce to two, with the same bytes and the same wrong events', async () => {
  const {stream,cuts} = recorded;
  const report = await check(stream, adapters.eager, {cuts, minimize:true});
  assert.deepEqual(report.cuts, [8,22,23,24,44,45]);
  assert.deepEqual(report.minimized.cuts, [22]);
  assert.equal(report.minimized.complete, true);
  assert.deepEqual(adapters.eager(splitAtCuts(bytes(stream), cuts)),
    adapters.eager(splitAtCuts(bytes(stream), report.minimized.cuts)));
  assert.deepEqual(report.failures, [{kind:'extra', cut:'recorded', index:1}]);
  assert.ok(!JSON.stringify(report).includes('Hello'));
});

test('a pair of boundaries can be necessary even if all single splits pass', async () => {
  const {stream} = repeated;
  const cuts = Object.freeze([23,46,48,54,58]);
  const report = await check(stream, adapters.dedupe, {cuts,minimize:true});
  assert.deepEqual(report.minimized.cuts, [23,46]);
  assert.equal(report.minimized.complete,true);
  assert.equal(report.failures[0].kind, 'missing');
  const control = await check(stream,adapters.buffered,{cuts,minimize:true});
  assert.deepEqual(control.failures,[]);
  assert.ok(!('minimized' in control));
});

test('the same difference kind and position with different output is a different bug', async () => {
  const parse = async parts => {
    const lengths = parts.map(chunk=>chunk.length).join();
    if(parts.length===1) return ['ok'];
    if(lengths==='2,2') throw Error('private');
    if(lengths==='1,3') return null;
    if(lengths==='1,1,2') return ['original'];
    return ['other'];
  };
  const report = await check('abcd',parse,{cuts:[1,2],minimize:true});
  assert.deepEqual(report.minimized.cuts,[1,2]);
  assert.equal(report.minimized.complete,true);
});

test('candidate exceptions, invalid output and mutations cannot manufacture a match',async()=>{
  const input = Buffer.from('abcde');
  const parse = async parts => {
    const size = parts.length;
    const ok = parts[0][0]===97;
    parts[0].fill(0);
    if(!ok) return ['corrupted'];
    if(size===1) return ['ok'];
    if(size===2) return parts[0].length===1 ? Promise.reject(Error('private')) : [];
    return ['wrong'];
  };
  const report = await check(input,parse,{cuts:[1,3],minimize:true});
  assert.deepEqual(report.minimized.cuts,[1,3]);
  assert.equal(input.toString(),'abcde');
  const invalid = await check(input,parse,{cuts:[1],minimize:true});
  assert.equal(invalid.failures[0].kind,'threw');
  assert.ok(!('minimized' in invalid));
});

test('reduction is opt-in, bounded and never claims completion at the trial limit',async()=>{
  let calls=0;
  const cuts = Array.from({length:300},(_,i)=>i+1);
  const parse = chunks=>{calls++; return [String(chunks.length)];};
  const report = await check('x'.repeat(301),parse,{cuts,minimize:true});
  assert.equal(report.minimized.complete,false);
  assert.deepEqual(report.minimized.cuts,cuts);
  assert.ok(calls<=98);
  assert.equal(calls,report.minimized.trials+2);
  await assert.rejects(check('abc',parse,{minimize:true}),/recorded/i);
  const old = await check('abc',parse,{cuts:[1]});
  assert.ok(!('minimized' in old));
});

test('refuse unstable reproductions and leave the original report intact',async()=>{
  let call=0;
  const report = await check('abcd',()=>[String(call++)],{cuts:[1,2],minimize:true});
  assert.equal(report.minimized,null);
  assert.equal(report.failures[0].kind,'changed');
});
