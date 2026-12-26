import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { samples, bytes } from '../chunkglass.mjs';

function file(t) {
  const dir=mkdtempSync(join(tmpdir(),'cut 22 🐋 '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'replay #.json');
}
function cli(status,...args){
  const r=spawnSync(process.execPath,['cli.mjs','--json',...args],{
    encoding:'utf8',cwd:new URL('../',import.meta.url),timeout:15000
  });
  assert.ifError(r.error);
  assert.equal(r.status,status,r.stdout+r.stderr);
  assert.equal(r.stderr,'');
  assert.doesNotMatch(r.stdout,/PRIVATE|鲸|total_tokens|Hello/);
  return JSON.parse(r.stdout);
}
const replay=(stream,model,cut)=>({version:1,stream,bytes:bytes(stream).length,model,cut});
test('a browser replay uses one exact cut and ignores stored output',t=>{
  const path=file(t);
  for(const [text,model,cut,status] of [
    [samples.tokens,'eager',22,1],[samples.tokens,'buffered',22,0],
    [samples.utf8,'lossy',16,1],[samples.multi,'reset',15,1],
    [samples.usage,'eager',34,1],['\uFEFFdata: "鲸"\r\n\r\n','buffered',1,0]
  ]){
    const value=replay(text,model,cut);
    writeFileSync(path,JSON.stringify({...value,whole:['PRIVATE'],split:['PRIVATE']}));
    const r=cli(status,'--replay',path);
    assert.deepEqual(r.replay,{model,cut});
    assert.equal(r.singleCuts,1);
    assert.equal(r.bytewise,false);
    assert.equal(r.bytes,value.bytes);
    if(status===1)assert.equal(r.failures[0].cut,cut);
  }
});
test('the saved parser failure and a real local adapter can be tested on the same cut',()=>{
  const args=['--replay','examples/byte-22.json'];
  assert.deepEqual(cli(1,...args).failures,[{cut:22,kind:'extra'}]);
  assert.deepEqual(cli(0,...args,'--adapter','examples/parser.mjs').replay,{cut:22,model:'custom'});
});
test('malformed files and conflicting options fail before any adapter import',t=>{
  const path=file(t),adapter=path+'.mjs',marker=path+'.marker';
  writeFileSync(adapter,'import {writeFileSync} from "node:fs";writeFileSync('+JSON.stringify(marker)+',"");export default ()=>["ok"];');
  const value=replay('data: PRIVATE\n\n','eager',3);
  for(const change of [{model:'toString'},{model:'__proto__'},{model:adapter},{version:2},{cut:0},{cut:1.2},
    {cut:value.bytes},{bytes:2},{stream:4},{stream:'\uD800',bytes:3,cut:1},{stream:'a'.repeat(65537),bytes:65537}]){
    writeFileSync(path,JSON.stringify({...value,...change}));
    cli(2,'--replay',path,'--adapter',adapter);
  }
  for (const raw of ['PRIVATE',Buffer.from([0xff]),Buffer.alloc(2097153)]){
    writeFileSync(path,raw);cli(2,'--replay',path,'--adapter',adapter);
  }
  writeFileSync(path,JSON.stringify({...value,model:'buffered',adapter}));
  cli(0,'--replay',path);
  for(const extra of [['--demo'],['--limit','2'],['--cut','2'],['--replay',path],['--adapter'],[adapter]]){
    cli(2,'--replay',path,...extra);
  }
  cli(2,'--adapter',adapter);
  assert.equal(existsSync(marker),false);
});
test('large and arbitrary byte offsets are reproduced without resampling',t=>{
  const path=file(t),text='data: '+ 'x'.repeat(65528)+'\n\n';
  const value=replay(text,'buffered',2);
  const fixed=JSON.stringify(value);
  writeFileSync(path,fixed.padEnd(2097152));
  assert.deepEqual(cli(0,'--replay',path).replay,{model:'buffered',cut:2});
  writeFileSync(path,fixed.padEnd(2097153));
  cli(2,'--replay',path);
});
