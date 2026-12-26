import { adapters, bytes, samples, difference, splitAt, offsets } from './chunkglass.mjs';

const $ = id => document.getElementById(id);
const ui = {
 guide:'命令行指南', tag:'流式数据切分实验室', heading:'哪一个字节让解析出错？',
 intro:'拖动分割线，对比整段接收与分两次接收时的事件。', stream:'输入流',case:'测试样本',
 tokens:'对话片段',utf8:'多语言文本',usage:'用量记录 · CRLF',multi:'多行事件',own:'自定义输入',
 reset:'重置',load:'打开文件',model:'解析方式',eager:'提前输出 JSON',lossy:'每块单独解码 UTF-8',
 discard:'丢弃未结束的事件',buffered:'完整缓冲对照',test:'测试字节切分',safe:'仅在本机处理 · 导出包含原文，请先脱敏',
 inspector:'切分结果',next:'下一个异常',whole:'一次送达',two:'分两次送达',compare:'改用完整缓冲',
 export:'导出复现数据',foot:'单切点扫描 · 仅比较 data 字段',ownParser:'测试自己的解析器 →',
 how:'需要 Node.js 20 或更高版本。演示会故意触发错误，方便你查看异常偏移量。',how2:'用你信任的本地适配器替换示例。适配器接收 Uint8Array[]，返回 string[] 或对应的 Promise。每次调用都需从新状态开始。',docs:'阅读中文文档 ↗'
};
const strings = [...document.querySelectorAll('[data-i]')].map(el=>[el,el.textContent]);
let zh = navigator.language.startsWith('zh');
let raw = '', view, notice, computing = false, job = 0;
let previous = 'eager';
const choose = (en,cn) => zh ? cn : en;
const parsers = {
 eager:['Emits valid JSON even before the blank line arrives.','JSON 一旦完整就输出，即使事件末尾的空行还没到。'],
 lossy:['Decodes each packet without keeping incomplete UTF-8 bytes.','每一块单独解码，不保留尚未完整的 UTF-8 字节。'],
 reset:['Parses packets in isolation, losing unfinished events.','单独解析每一块，丢弃尚未结束的事件。'],
 buffered:['Decodes incrementally, then parses the full text as a reference.','连续解码，最后对完整文本进行对照解析。']
};
function labels(){
 $('size').textContent=bytes(raw).length+choose(' bytes',' 字节');
 const lines=new Set(raw.match(/\r\n|\r|\n/g));
 $('eol').textContent=lines.size>1?choose('Mixed','混合换行'):
   lines.has('\r\n')?'CRLF':lines.has('\r')?'CR':lines.size?'LF':'—';
 $('model-desc').textContent=choose(...parsers[$('parser').value]);
}
function language(){
 document.documentElement.lang=zh?'zh':'en';
 strings.forEach(([el,s])=>el.textContent=zh?ui[el.dataset.i]:s);
 $('lang').textContent=zh?'EN':'中文';
 for(const [id,en,cn] of [['input','SSE input','SSE 输入'],['prev','Previous mismatch','上一个异常'],
   ['range','Split point','字节切点'],['close','Close','关闭']]){
   $(id).setAttribute('aria-label',choose(en,cn));
 }
 document.querySelector('#help a').href=zh?'https://github.com/jayjay9191/chunkglass/blob/main/README.zh-CN.md':'https://github.com/jayjay9191/chunkglass#readme';
 labels();
 if (view) paint();
 else if(computing) $('empty').textContent=choose('Comparing byte boundaries…','正在比对…');
 else invalidate(notice);
}
function invalidate(error=['Run the test to update this comparison.','运行测试以更新对比。']){
 job++; computing=false; notice=error; view=null;
 labels();$('result').hidden=true;$('empty').hidden=false;
 $('empty').textContent=choose(...error);
 $('status').className=''; $('status').textContent=choose('Waiting','待测试');
}
function use(text){raw=text;$('input').value=text;labels()}
function sample(){
 const key=$('fixture').value;
 if(key==='own'){use('');invalidate();$('input').focus();return}
 $('parser').value=key==='utf8'?'lossy':key==='multi'?'reset':'eager';
 use(samples[key]);run();
}
async function run(prev=null){
 const seq=++job, data=bytes(raw), model=$('parser').value;
 labels();
 if(model!=='buffered')previous=model;
 if(data.length<2 || data.length>65536)return invalidate(['Use a fixture of 2–65,536 bytes.','请使用 2～65,536 字节的样本。']);
 const base=adapters[model]([data]);
 if(!base.length)return invalidate(['No data events. End each SSE event with a blank line.','没有可用事件，请用空行结束每个 SSE 事件。']);
 const cuts=offsets(data.length,Math.min(2048, Math.floor(8*1024*1024/data.length)));
 if(prev && prev<data.length && !cuts.includes(prev)){
   cuts.push(prev);cuts.sort((a,b)=>a-b);
 }
 const errors=new Set();
 computing=true;view=null;$('empty').hidden=false;$('result').hidden=true;
 $('empty').textContent=choose('Comparing byte boundaries…','正在比对…');$('status').textContent='…';
 let start=performance.now();
 for (const cut of cuts){
   if(difference(base,adapters[model](splitAt(data,cut))))errors.add(cut);
   if(performance.now()-start>18){
     await new Promise(resolve=>setTimeout(resolve,0));
     if(seq!==job)return;
     start=performance.now();
   }
 }
 computing=false;
 view={data,base,model,cuts,errors,cut:prev && cuts.includes(prev)?prev:errors.values().next().value??cuts[Math.floor(cuts.length/2)]};
 $('range').max=cuts.length-1;$('result').hidden=false;$('empty').hidden=true;
 paint();
}
function drawRail(){
 if(!view)return;
 const {cuts,errors}=view,c=$('rail'), dpr=window.devicePixelRatio||1;
 c.width=Math.round(c.clientWidth*dpr);c.height=Math.round(c.clientHeight*dpr);
 const g=c.getContext('2d'), w=c.width/cuts.length;
 for(const bad of [false,true]) {
   g.fillStyle=bad?'#f0643f':'#bac7ff';
   cuts.forEach((n,i)=>{
     if(errors.has(n)!==bad)return;
     const gap=w>5*dpr?2*dpr:0, inset=bad?0:4*dpr;
     g.fillRect(Math.floor(w*i+gap/2),inset,Math.max(1,Math.ceil(w-gap)),c.height-2*inset);
   });
 }
}
function events(id,items,highlight,focus){
 const start=Math.max(0,Math.min(items.length-60,focus-3));
 const list=$(id),end=Math.min(items.length,start+60);
 const rows=items.slice(start,end).map((s,i)=>{
  const el=document.createElement('li');
  el.textContent=s||choose('(empty)','（空）');
  if(i+start===highlight)el.className='diff';
  return el;
 });
 list.style.counterReset='row '+start;
 list.replaceChildren(...rows);
 const target=rows[Math.min(focus-start,rows.length-1)];
 list.scrollTop=target && focus-start>2 ?
   target.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop-34:0;
 const unit=items.length===1?choose(' event',' 条'):choose(' events',' 条');
 $(id==='base'?'countA':'countB').textContent=items.length>60?
   (start+1)+'–'+end+' / '+items.length : items.length+unit;
}
function showBytes(data,cut){
 const els=[];
 for(let i=cut-7;i<cut+7;i++){
   if(i===cut){const sep=document.createElement('span');sep.className='seam';els.push(sep)}
   const byte=data[i], el=document.createElement('div');
   el.className='byte'+(i===cut||i===cut-1?' near':'');
   if(byte!==undefined){
    const ch=document.createElement('b');
    ch.textContent=byte===10?'↵':byte===13?'␍':byte===32?'␣':byte>=33 && byte<127?String.fromCharCode(byte):'·';
    el.title=choose('Byte ','字节 ')+(i+1);
    el.append(ch,byte.toString(16).padStart(2,'0').toUpperCase());
   }
   els.push(el);
 }
 $('hex').replaceChildren(...els);
}
function paint(){
 if(!view)return;
 const {data,model,base,errors,cut,cuts}=view;
 const out=adapters[model](splitAt(data,cut)), delta=difference(base,out);
 const n=cuts.length, idx=cuts.indexOf(cut);
 const stat=$('status');stat.className=errors.size?'':'ok';
 stat.textContent=zh?('异常 '+errors.size+' / '+n):(errors.size+' of '+n+' cuts differ');
 $('cutname').textContent=choose('Byte ','字节 ')+cut;
 $('total').textContent='/ '+data.length;
 $('range').value=idx;$('range').setAttribute('aria-valuetext',$('cutname').textContent);
 $('prev').disabled=$('next').disabled=!errors.size;
 $('pointer').style.left=(100*(idx+.5)/n)+'%';
 $('scale').textContent=(n===data.length-1?choose('All single cuts','全部单切点'):choose('Sampled cuts','抽样切点'))+choose(' · Orange = mismatch',' · 橙色为异常');
 $('end').textContent=data.length;
 drawRail(); showBytes(data,cut);
 const tips={
  extra: ['An extra event was emitted','多输出了一条事件','The first packet already contains valid JSON. Parsing the full frame emits it again or extends an earlier value.','第一块已有合法 JSON。完整事件到达后再次解析，可能重复输出，也可能补全先前输出的值。'],
  missing:['An event disappeared','事件丢失','An incomplete frame was discarded at the cut. The second packet cannot reconstruct it.','第一块末尾的残段被丢弃。仅靠第二块无法还原该事件。'],
  changed:['Payload text changed','事件内容发生变化','The two reads produce different text. A cut inside a multi-byte character can introduce replacement characters.','两次读取的结果不同。一个多字节字符被拆开时，可能产生替换字符。'],
  match:['Same events at this cut','这个切点的输出一致','Both packet schedules produce the same data at this offset. Try another cut or switch parser models.','这个切点下两种接收方式的输出相同。可移动切点或切换解析方式。']
 };
 if(model==='reset')tips.changed=['Part of an event was lost','部分事件内容丢失',
   'The parser discarded the first part of a multiline event and only kept the later lines.',
   '逐块解析丢弃了多行事件的前半部分，只保留了后面的行。'];
 const [en,cn,detail,hint]=tips[delta?.kind||'match'];
 $('reason').textContent=choose(en,cn);$('explain').textContent=choose(detail,hint);
 const focus=delta?.index??0;
 events('base',base,delta?.kind==='missing'?focus:-1,focus);
 events('actual',out,delta?focus:-1,focus);
 $('ref').textContent=model==='buffered'?choose('Restore parser','恢复原解析器'):choose('Try buffered parser','改用完整缓冲');
}
function jump(back){
 const failures=[...view.errors];
 if(back)failures.reverse();
 view.cut=failures.find(n=>back?n<view.cut:n>view.cut)??failures[0];paint();
}
$('lang').onclick=()=>{zh=!zh;language()};
$('fixture').onchange=sample;
$('reset').onclick=()=>{if($('fixture').value==='own')$('fixture').value='tokens';sample()};
$('parser').onchange=()=>run(view?.cut);
// Selection positions count normalized newlines. Map them back to the imported bytes.
function rawPosition(pos){
 let i=0;
 while(pos-->0 && i<raw.length){
   i+=raw[i]==='\r' && raw[i+1]==='\n'?2:1;
 }
 return i;
}
function edit(start,end,insert){
 raw=raw.slice(0,rawPosition(start))+insert+raw.slice(rawPosition(end));
 $('fixture').value='own';invalidate();
}
$('input').onpaste=e=>{
 const text=e.clipboardData?.getData('text/plain');
 if(!text)return;
 e.preventDefault();
 const t=e.target,{selectionStart:start,selectionEnd:end}=t;
 edit(start,end,text);
 t.value=raw;
 t.selectionStart=t.selectionEnd=start+text.replace(/\r\n?/g,'\n').length;
};
$('input').oninput=e=>{
 const next=e.target.value,old=raw.replace(/\r\n?/g,'\n');
 let start=0,tail=0,limit=Math.min(next.length,old.length);
 while(start<limit && next[start]===old[start])start++;
 while(tail<limit-start && next.at(-1-tail)===old.at(-1-tail))tail++;
 const newline=raw.match(/\r\n|\r|\n/)?.[0]??'\n';
 edit(start,old.length-tail,next.slice(start,next.length-tail).replace(/\n/g,newline));
};
$('run').onclick=()=>{run().then(()=>{if(view && innerWidth<=790)document.querySelector('.inspect').scrollIntoView({block:'start'})})};
$('range').oninput=e=>{if(view){view.cut=view.cuts[Number(e.target.value)];paint()}};
$('prev').onclick=()=>jump(true); $('next').onclick=()=>jump(false);
$('ref').onclick=()=>{
 if(view.model==='buffered')$('parser').value=previous;
 else $('parser').value='buffered';
 run(view.cut);
};
$('file').onclick=()=>$('upload').click();
$('upload').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;
 e.target.value='';
 const replay=/\.json$/i.test(file.name);
 const request=++job;
 try{
  if(file.size>(replay?2*1024*1024:65536))throw new Error();
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
  if(request!==job)return;
  let stream=text,offset=null;
  if(replay){
   const report=JSON.parse(text);
   if(report?.version!==1 || typeof report.stream!=='string' ||
     typeof report.model!=='string' || !Object.hasOwn(adapters,report.model) ||
     !Number.isSafeInteger(report.cut) || report.cut<1 ||
     report.bytes!==bytes(report.stream).length || report.bytes>65536 ||
     report.cut>=report.bytes)throw new Error();
   $('parser').value=report.model;
   stream=report.stream;offset=report.cut;
  }
  $('fixture').value='own';use(stream);run(offset);
 }catch{
   if(request===job)invalidate(replay?['Choose a valid Chunkglass JSON replay.','请选择有效的 Chunkglass JSON 复现文件。']:
    ['Choose a UTF-8 text file up to 64 KiB.','请选择不超过 64 KiB 的 UTF-8 文本。']);
 }
};
$('export').onclick=()=>{
 if(!view)return;
 const {data,cut,model}=view;
 const blob=new Blob([JSON.stringify({version:1,model,cut,stream:raw,bytes:data.length,
  whole:view.base,split:adapters[model](splitAt(data,cut))},null,2)],{type:'application/json'});
 const link=document.createElement('a');
 link.href=URL.createObjectURL(blob);link.download='chunkglass-'+cut+'.json';link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
document.querySelectorAll('.guide').forEach(b=>b.onclick=()=>$('help').showModal());
$('close').onclick=()=>$('help').close();
window.addEventListener('resize',drawRail);
// Only built-in fixtures can be selected by a shared URL.
const preset=new URLSearchParams(location.search).get('case');
if(Object.hasOwn(samples,preset))$('fixture').value=preset;
language();sample();
