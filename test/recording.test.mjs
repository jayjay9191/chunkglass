import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as lab from '../chunkglass.mjs';

const { bytes, check, readReplay, capture, splitAtCuts } = lab;
const encode = obj => bytes(JSON.stringify(obj));
const streamOf = chunks => new ReadableStream({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  }
});

test('a repeat is a valid event even if it arrives in an identical read',async()=>{
  const {readFileSync} = await import('node:fs');
  const fixture = readFileSync(new URL('../examples/repeated.json', import.meta.url));
  assert.deepEqual(readReplay(fixture), lab.repeated);
  const {stream,cuts,model}=lab.repeated;
  const parser=lab.adapters[model];
  const sweep=await check(stream,parser);
  assert.equal(sweep.singleCuts,59);
  assert.equal(sweep.bytewise,true);
  assert.deepEqual(sweep.failures,[]);
  const r=await check(stream,parser,{cuts});
  assert.deepEqual(r.failures,[{cut:'recorded',kind:'missing',index:1}]);
  const complete=await check(stream,lab.adapters.buffered,{cuts});
  assert.equal(complete.events,3);
  assert.deepEqual(complete.failures,[]);
});

test('capture and replay preserve the BOM, CRLF, and a four-byte character across reads', async () => {
  const stream = '\uFEFFdata: 🐋\r\n\r\n', raw = bytes(stream);
  const chunks = [raw.slice(0,1),raw.slice(1,10),raw.slice(10,12),raw.slice(12)];
  const body = streamOf(chunks);
  const rec = await capture(body,{model:'lossy'});
  assert.equal(body.locked,false);
  assert.deepEqual(rec,{version:2,model:'lossy',stream,bytes:raw.length,cuts:[1,10,12]});
  const saved=readReplay(encode({...rec,whole:['ignore'],adapter:'do not run'}));
  assert.deepEqual(saved,{stream,model:'lossy',cuts:rec.cuts});
  assert.deepEqual(splitAtCuts(bytes(saved.stream),saved.cuts),chunks);
  assert.deepEqual((await check(stream,lab.adapters.buffered,{cuts:saved.cuts})).failures,[]);
  // Corrupting the BOM hides the data field. Splitting just the whale corrupts its value.
  assert.equal((await check(stream,lab.adapters.lossy,{cuts:saved.cuts})).failures[0].kind,'missing');
  assert.equal((await check(stream,lab.adapters.lossy,{cuts:[10,12]})).failures[0].kind,'changed');
});

test('a single read is valid, and copied bytes survive buffer reuse', async () => {
  const body=streamOf([bytes('abc')]);
  assert.deepEqual(await capture(body),{version:2,model:'buffered',stream:'abc',bytes:3,cuts:[]});
  const shared = new Uint8Array(2);
  let next = 0;
  const reused = new ReadableStream({
    pull(controller) {
      shared.set(bytes(next++ === 0 ? 'ab' : 'cd'));
      controller.enqueue(shared);
      if (next === 2) controller.close();
    }
  }, {highWaterMark: 0});
  const trace = await capture(reused);
  assert.equal(trace.stream, 'abcd');
  assert.deepEqual(trace.cuts, [2]);

  const raw=Buffer.from('abcd');
  const parts=splitAtCuts(raw,[1,3]);
  parts[0].fill(45);
  assert.equal(raw.toString(),'abcd');
  const cuts=[1,2];
  let seen;
  const result=await check(raw,async parts=>{
    cuts[0]=3;
    seen=parts.map(p=>p.length);
    return ['ok'];
  },{cuts});
  assert.deepEqual(seen,[1,1,2]);
  assert.deepEqual(result.cuts,[1,2]);
});

test('capture rejects incomplete UTF-8, empty reads, invalid models and excess bytes', async () => {
  for (const bad of [[bytes('x')],[Uint8Array.of(65,255)],[bytes('ok'),new Uint8Array()],['not bytes']])
    await assert.rejects(capture(streamOf(bad)));
  const untouched=streamOf([bytes('ok')]);
  await assert.rejects(capture(untouched,{model:'toString'}));
  assert.equal(untouched.locked,false);
  let cancelled=false;
  const large=new ReadableStream({
    start(c){c.enqueue(new Uint8Array(65537));},
    cancel(){cancelled=true;}
  });
  await assert.rejects(capture(large),/65536/);
  assert.equal(cancelled,true);
  assert.equal(large.locked,false);
});

test('v2 validates every boundary including sparse and ambiguous inputs',async()=>{
  const base={version:2,model:'eager',stream:'abcd',bytes:4,cuts:[1,2]};
  for (const cuts of [null,1,'2',[1,,3],[0],[4],[1.5],[2,2],[2,1],['2'],[1,2,3,4]]) {
    assert.throws(()=>readReplay(encode({...base,cuts})));
    assert.throws(()=>splitAtCuts(bytes('abcd'),cuts));
    await assert.rejects(check('abcd',()=>['ok'],{cuts}));
  }
  for(const ext of [{cut:1},{version:1,cut:1},{version:3},{stream:'a',bytes:1,cuts:[]}]){
    assert.throws(()=>readReplay(encode({...base,...ext})));
  }
  for(const choice of [{cut:1},{limit:1},{bytewise:true}]){
    await assert.rejects(check('abcd',()=>['ok'],{cuts:[1],...choice}));
  }
});

test('CLI preserves the captured schedule, isolates output and rejects invalid inputs before import',t=>{
  const dir=mkdtempSync(join(tmpdir(),'chunkglass-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'sample.json'), marker=join(dir,'loaded'), mod=join(dir,'parse.mjs');
  const invoke=(status,...args)=>{
    const r=spawnSync(process.execPath,['cli.mjs','--json',...args],{cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:15000});
    assert.ifError(r.error);
    assert.equal(r.status,status,r.stdout+r.stderr);
    assert.doesNotMatch(r.stdout+r.stderr,/Hello|SECRET|🐋/);
    return JSON.parse(r.stdout);
  };
  const rec={version:2,...lab.recorded,bytes:bytes(lab.recorded.stream).length,adapter:mod};
  writeFileSync(mod,'import {writeFileSync} from "node:fs";writeFileSync('+JSON.stringify(marker)+',"");export default ()=>["SECRET"];');
  writeFileSync(path,encode({...rec,cuts:[1,1]}));
  invoke(2,'--replay',path,'--adapter',mod);
  writeFileSync(path,encode(rec));
  const r=invoke(1,'--replay',path);
  assert.equal(existsSync(marker),false);
  assert.deepEqual(r.replay,{model:'eager',cuts:rec.cuts});
  assert.equal('cuts' in r,false);
  assert.deepEqual(r.failures,[{cut:'recorded',kind:'extra'}]);
  assert.equal(invoke(0,'--replay',path,'--adapter','examples/parser.mjs').replay.model,'custom');
  assert.deepEqual(invoke(1,'--demo','--cuts',rec.cuts.join(',')).failures,r.failures);
  for(const args of [['--cut','22'],['--limit','2'],['--cuts','2,3']])invoke(2,'--demo','--cuts','2,3',...args);
  for(const val of ['1,','2,1','0','1,1','1,62','+1','1.5','1e3',''])invoke(2,'--demo','--cuts',val);
});

test('the checked-in seven-read trace matches an actual Web Response body',async()=>{
  const {readFileSync}=await import('node:fs');
  const saved=JSON.parse(readFileSync(new URL('../examples/recorded.json',import.meta.url),'utf8'));
  const parts=['data: {"','text":"Hello"}','\n','\n','data: {"text":" 🐋','"','}\n\ndata: [DONE]\n\n'];
  const response=new Response(streamOf(parts.map(bytes)));
  const result=await capture(response.body,{model:'eager'});
  assert.deepEqual(result,saved);
  assert.deepEqual(readReplay(encode(saved)),lab.recorded);
  assert.equal(response.bodyUsed,true);
});

test('a cancelled or interrupted body fails without holding the reader',async()=>{
  const body=new ReadableStream({
    start(c) { c.enqueue(bytes('ab')); },
    pull(c) { c.error(new Error('stream stopped')); }
  });
  await assert.rejects(capture(body),/stream stopped/);
  assert.equal(body.locked,false);
});

test('the largest bytewise replay round-trips without sampling',async()=>{
  const stream='data: '+'a'.repeat(65528)+'\n\n';
  const cuts=Array.from({length:65535},(_,i)=>i+1);
  const saved=readReplay(encode({version:2,model:'buffered',bytes:65536,cuts,stream}));
  const r=await check(stream,lab.adapters.buffered,{cuts:saved.cuts});
  assert.deepEqual(r.failures,[]);
  assert.equal(r.cuts.length,65535);
  assert.equal(r.exhaustiveSingleCuts,false);
});
