import { check, adapters, bytes, samples, recorded, repeated, difference, splitAt, splitAtCuts, offsets, readReplay, replayLimit, pairLimit } from './chunkglass.mjs';

const $ = id => document.getElementById(id);
const ui = {
 replayHint:'在仓库根目录运行以下命令。把示例文件名换成网页导出的 JSON 文件，即可按原分块方式复测。',
 recorded:'录制分块 · 对话',recordMode:'录制分块',scanMode:'单切点扫描',start:'起点',finish:'终点',
 repeat:'误删重复事件',dedupe:'误删相同块',chunk:'分块',byte:'字节',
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
let previous = 'eager', recording = null;
// Extra checks belong to the current bytes, including across parser changes.
const extraCuts = new Set();
let scanCut = null; // A new sweep temporarily clears the rendered view.
const choose = (en,cn) => zh ? cn : en;
const glyphDecoder = new TextDecoder('utf-8',{ignoreBOM:true});
const parsers = {
 eager:['Emits valid JSON even before the blank line arrives.','JSON 一旦完整就输出，即使事件末尾的空行还没到。'],
 lossy:['Decodes each packet without keeping incomplete UTF-8 bytes.','每一块单独解码，不保留尚未完整的 UTF-8 字节。'],
 reset:['Parses packets in isolation, losing unfinished events.','单独解析每一块，丢弃尚未结束的事件。'],
 dedupe:['Mistakes identical consecutive chunks ending in two LFs for retries.','把连续出现、以两个 LF 结尾的相同块误判为重传。'],
 buffered:['Decodes incrementally, then parses the full text as a reference.','连续解码，最后对完整文本进行对照解析。']
};
function labels(){
 const replaying=recording?.active;
 $('modes').hidden=!recording;
 $('record-mode').textContent=recording?.pair?choose('Found cuts','搜索结果'):choose('Recorded chunks',ui.recordMode);
 $('record-mode').setAttribute('aria-pressed',String(!!replaying));
 $('scan-mode').setAttribute('aria-pressed',String(!replaying));
 $('intro').textContent=replaying?
   choose('Replay every chunk in order. Select a chunk to inspect the bytes at either edge.','按录制顺序重放所有分块。选择一块，查看起点或终点两侧的字节。'):
   choose('Move the cut between two packets. See exactly when the parser changes its output.',ui.intro);
 $('run-label').textContent=replaying?choose('Replay chunks','重放全部分块'):choose('Test byte boundaries',ui.test);
 $('foot-label').textContent=replaying?choose('Recorded chunks · Compares data fields only','录制分块 · 仅比较 data 字段'):
   choose('Single-cut sweep · Compares data fields only',ui.foot);
 if(recording?.pair){
   $('intro').textContent=choose('Inspect the three chunks that the search found. Switch parsers to compare the same two cuts.','查看搜索找到的三个分块。切换解析方式，在相同切点下对比结果。');
   $('foot-label').textContent=choose('Pair replay · Compares data fields only','双切点重放 · 仅比较 data 字段');
 }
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
 for(const [id,en,cn] of [['input','SSE input','SSE 输入'],['modes','Delivery mode','接收模式'],
   ['edges','Byte offsets','字节偏移量'],['close','Close','关闭']]){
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
function use(text,cuts=null){
 extraCuts.clear();scanCut=null;
 raw=text;$('input').value=text;
 recording=cuts ? {cuts,active:true,index:0,edge:'end'} : null;
}
function sample(){
 const key=$('fixture').value;
 if(key==='own'){use('');invalidate();$('input').focus();return}
 if(key==='recorded'||key==='repeat'){
   const example=key==='repeat'?repeated:recorded;
   $('parser').value=example.model;
   use(example.stream,example.cuts);
   recording.index=1;
   run();return;
 }
 $('parser').value=key==='utf8'?'lossy':key==='multi'?'reset':'eager';
 use(samples[key]);run();
}
async function run(prev=scanCut){
 scanCut=prev;
 const seq=++job, data=bytes(raw), model=$('parser').value;
 labels();
 if(model!=='buffered')previous=model;
 if(data.length<2 || data.length>65536)return invalidate(['Use a fixture of 2–65,536 bytes.','请使用 2～65,536 字节的样本。']);
 const base=adapters[model]([data]);
 if(!base.length)return invalidate(['No data events. End each SSE event with a blank line.','没有可用事件，请用空行结束每个 SSE 事件。']);
 if(recording?.active){
   const out=adapters[model](splitAtCuts(data,recording.cuts));
   computing=false;
   view={data,base,model,out};
   $('result').hidden=false;$('empty').hidden=true;
   paint();return;
 }
 const cuts=offsets(data.length,Math.min(2048, Math.floor(8*1024*1024/data.length)));
 if(prev && prev<data.length && !cuts.includes(prev))extraCuts.add(prev);
 if(extraCuts.size){
   cuts.push(...extraCuts);cuts.sort((a,b)=>a-b);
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
 $('result').hidden=false;$('empty').hidden=true;
 paint();
}
function drawRail(){
 if(!view)return;
 const c=$('rail'), dpr=window.devicePixelRatio||1;
 c.width=Math.round(c.clientWidth*dpr);c.height=Math.round(c.clientHeight*dpr);
 if(recording?.active){
   const g=c.getContext('2d'), n=recording.cuts.length+1, w=c.width/n;
   const gap=n>1 && w>6*dpr ? 2*dpr : 0;
   g.fillStyle='#dee5ff';g.fillRect(0,0,c.width,c.height);
   // At most one label per visible cell, even for a bytewise recording.
   g.font='bold '+Math.round(13*dpr)+'px Consolas, monospace';
   g.textAlign='center';g.textBaseline='middle';
   if(gap)for(let i=1;i<n;i++)g.clearRect(i*w-gap/2,0,gap,c.height);
   const width=Math.max(3*dpr,w-gap);
   g.fillStyle='#314fe4';g.fillRect(Math.min(recording.index*w+gap/2,c.width-width),0,width,c.height);
   if(w>30*dpr)for(let i=0;i<n;i++){
     g.fillStyle=i===recording.index?'white':'#3752a9';
     g.fillText(i+1,(i+.5)*w,c.height/2);
   }
   return;
 }
 const {cuts,errors}=view;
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
// Return a UTF-16 offset at a code point boundary, even for two emoji
// with a shared high surrogate. A shorter payload can end at this offset.
function firstChanged(a,b){
 let i=0;
 while(i<a.length && i<b.length && a.codePointAt(i)===b.codePointAt(i)){
   i+=a.codePointAt(i)>0xffff?2:1;
 }
 return i;
}
function events(id,items,highlight,focus,changedAt){
 let marker;
 const start=Math.max(0,Math.min(items.length-60,focus-3));
 const list=$(id),end=Math.min(items.length,start+60);
 const rows=items.slice(start,end).map((s,i)=>{
  const el=document.createElement('li');
  if(i+start===focus && changedAt!==undefined && s){
    const text=document.createElement('span');
    marker=document.createElement('mark');
    const end=changedAt+(s.codePointAt(changedAt)>0xffff?2:1);
    marker.textContent=s.slice(changedAt,end);
    text.append(s.slice(0,changedAt),marker,s.slice(end));
    el.append(text);
  }else el.textContent=s||choose('(empty)','（空）');
  if(i+start===highlight)el.className='diff';
  return el;
 });
 list.style.counterReset='row '+start;
 list.replaceChildren(...rows);
 const target=marker??rows[Math.min(focus-start,rows.length-1)];
 list.scrollTop=target && (marker || focus-start>2) ?
   target.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop-34:0;
 const unit=items.length===1?choose(' event',' 条'):choose(' events',' 条');
 $(id==='base'?'countA':'countB').textContent=items.length>60?
   (start+1)+'–'+end+' / '+items.length : items.length+unit;
}
// A captured edge may fall inside a code point. Decode its full sequence
// from the original stream, never by decoding the chunks independently.
function character(data,i){
 let start=i;
 while(start && (data[start]&0xc0)===0x80)start--;
 let end=start+1;
 while((data[end]&0xc0)===0x80)end++;
 const v=data[start];
 const text=v===10?'↵':v===13?'␍':v===32?'␣':v===9?'⇥':v<32||v===127?'·':
   glyphDecoder.decode(data.subarray(start,end));
 return {text,start,size:end-start};
}
function showBytes(data,cut){
 const els=[];
 for(let i=cut-7;i<cut+7;i++){
   if(i===cut){const sep=document.createElement('span');sep.className='seam';els.push(sep)}
   const byte=data[i], el=document.createElement('div');
   el.className='byte'+(i===cut||i===cut-1?' near':'');
   if(byte!==undefined){
    const ch=document.createElement('b');
    const {text,start,size}=character(data,i);
    ch.textContent=i===start?text:'·';
    el.title=choose('Byte ','字节 ')+(i+1)+(size>1?' · '+text+' '+(i-start+1)+'/'+size:'');
    el.append(ch,byte.toString(16).padStart(2,'0').toUpperCase());
   }
   els.push(el);
 }
 $('hex').replaceChildren(...els);
}
function inspectChunk(){
 const {data}=view, {index,cuts,edge}=recording;
 const n=cuts.length+1, start=cuts[index-1]??0, end=cuts[index]??data.length;
 const offset=edge==='start'?start:end;
 $('cutname').textContent=choose('Chunk '+(index+1)+' / '+n,'第 '+(index+1)+' / '+n+' 块');
 $('chunk-number').max=n;$('chunk-number').value=index+1;
 $('chunk-count').textContent='/ '+n;
 $('total').textContent=(end-start)+choose(end-start===1?' byte':' bytes',' 字节');
 $('range').value=index;
 $('range').setAttribute('aria-valuetext',$('cutname').textContent+choose(', offsets ',', 偏移量 ')+start+'–'+end);
 $('prev').disabled=!index;$('next').disabled=index===n-1;
 $('start-byte').textContent=start;$('end-byte').textContent=end;
 $('start-edge').setAttribute('aria-pressed',String(edge==='start'));
 $('end-edge').setAttribute('aria-pressed',String(edge==='end'));
 let context;
 if(offset===0)context=choose('Stream start','数据流起点');
 else if(offset===data.length)context=choose('Stream end','数据流终点');
 else {
   const right=character(data,offset);
   context=right.start<offset?
     right.text+' · UTF-8 '+(offset-right.start)+'/'+right.size:
     character(data,offset-1).text+' ┊ '+right.text;
 }
 $('context').textContent=context;
 drawRail();showBytes(data,offset);
}
function paint(selectedOutput){
 if(!view)return;
 const {data,model,base,errors,cut,cuts}=view;
 const replaying=!!recording?.active;
 const out=replaying?view.out:(selectedOutput??adapters[model](splitAt(data,cut))), delta=difference(base,out);
 const stat=$('status'),n=replaying?recording.cuts.length+1:cuts.length;
 $('cutname').hidden=!replaying || n>30;
 $('jump').hidden=!replaying || n<=30;
 $('byte-jump').hidden=replaying;
 $('byte-error').textContent='';
 $('axis').hidden=$('pointer').hidden=replaying;
 $('boundaries').hidden=!replaying;
 showReduction(delta);
 showPairs();
 $('range').max=n-1;$('range').disabled=n===1;
 // Map the native slider hit areas onto the equal-width canvas cells.
 $('range').style.setProperty('--cell',replaying?100/n+'%':'1px');
 $('prev').setAttribute('aria-label',replaying?choose('Previous chunk','上一块'):choose('Previous mismatch','上一个异常'));
 $('next-label').textContent=replaying?choose('Next chunk','下一块'):choose('Next mismatch',ui.next);
 $('range').setAttribute('aria-label',replaying?choose('Inspect chunk','查看分块'):choose('Split point','字节切点'));
 $('export-label').textContent=replaying?choose('Export recording','导出录制分块'):
   recording?choose('Export single cut','导出单切点'):choose('Export replay',ui.export);
 if(replaying && recording.pair)$('export-label').textContent=choose('Export found cuts','导出搜索结果');
 if(replaying && recording.original)$('export-label').textContent=choose('Export reduced replay','导出精简复现');
 if(replaying){
   stat.className=delta?'':'ok';
   stat.textContent=delta?choose('Events differ','输出不同'):choose('Same events','输出一致');
   $('delivery').textContent=choose(n+(n===1?' chunk':' chunks'),n+' 块送达');
   inspectChunk();
 }else{
   const idx=cuts.indexOf(cut);
   scanCut=cut;
   stat.className=errors.size?'':'ok';
   stat.textContent=zh?('异常 '+errors.size+' / '+n):(errors.size+' of '+n+' cuts differ');
   $('delivery').textContent=choose('Two packets',ui.two);
   $('cutname').textContent=choose('Byte ','字节 ')+cut;
   const field=$('byte-number');
   field.value=cut;field.max=data.length-1;
   field.title=choose('Split after byte ','在此字节后切分 ')+ '(1–'+field.max+')';
   $('total').textContent='/ '+data.length;
   $('range').value=idx;$('range').setAttribute('aria-valuetext',$('cutname').textContent);
   $('prev').disabled=$('next').disabled=!errors.size;
   $('pointer').style.left=(100*(idx+.5)/n)+'%';
   $('scale').textContent=(n===data.length-1?choose('All single cuts','全部单切点'):choose('Sampled cuts','抽样切点'))+choose(' · Orange = mismatch',' · 橙色为异常');
   $('end').textContent=data.length;
   drawRail();showBytes(data,cut);
 }
 const tips={
  extra: ['An extra event was emitted','多输出了一条事件','The first packet already contains valid JSON. Parsing the full frame emits it again or extends an earlier value.','第一块已有合法 JSON。完整事件到达后再次解析，可能重复输出，也可能补全先前输出的值。'],
  missing:['An event disappeared','事件丢失','An incomplete frame was discarded at the cut. The second packet cannot reconstruct it.','第一块末尾的残段被丢弃。仅靠第二块无法还原该事件。'],
  changed:['Payload text changed','事件内容发生变化','The two reads produce different text. A cut inside a multi-byte character can introduce replacement characters.','两次读取的结果不同。一个多字节字符被拆开时，可能产生替换字符。'],
  match:['Same events at this cut','这个切点的输出一致','Both packet schedules produce the same data at this offset. Try another cut or switch parser models.','这个切点下两种接收方式的输出相同。可移动切点或切换解析方式。']
 };
 if(model==='reset')tips.changed=['Part of an event was lost','部分事件内容丢失',
   'The parser discarded the first part of a multiline event and only kept the later lines.',
   '逐块解析丢弃了多行事件的前半部分，只保留了后面的行。'];
 if(replaying){
   if(model==='lossy')tips.changed=['Payload text changed','事件内容发生变化',
     'A chunk ends inside a UTF-8 character. Decoding the chunks separately adds replacement characters.',
     '分块边界落在一个 UTF-8 字符内部。逐块单独解码时，原字符变成了替换字符。'];
   tips.extra=['Extra events','出现额外事件','The parser emitted JSON before the blank line, then emitted it again when the event ended.','解析器在空行到达前就输出了 JSON，事件结束时又输出了一次。'];
   tips.missing=['Events went missing','事件丢失','Parsing each chunk in isolation discards events that span multiple chunks.','单独解析每块时，跨越多个分块的事件会被丢弃。'];
   tips.match=['The recording matches','录制结果一致',n===1?'This recording contains one chunk. Use the single-cut sweep to try other splits.':'All recorded chunks together produced the same events as one packet.',
     n===1?'这份录制只有一块。切换到单切点扫描可尝试其他切法。':'按录制顺序接收所有分块与一次接收全部字节，得到的事件相同。'];
 }
 if(model==='dedupe'){
   tips.missing=['A repeated event disappeared','重复事件被误删',
     'The parser mistook an identical chunk for a retry. Separate events can carry the same data.',
     '解析器把相同的分块当作重传。不同的事件也可能携带相同的数据。'];
   if(raw===repeated.stream && (!replaying || (recording.cuts.length===repeated.cuts.length &&
      recording.cuts.every((c,i)=>c===repeated.cuts[i])))){
     if(replaying){
       tips.missing[2]='Chunks 1 and 2 contain identical events. The parser mistook the second for a retry. All '+(data.length-1)+' single cuts pass.';
       tips.missing[3]='前两块各有一条内容相同的事件。解析器把第二块当作重传丢弃了。全部 '+(data.length-1)+' 个单切点都测不出这个问题。';
     }else if(!errors.size){
       tips.match=['Every single cut passes','所有单切点均通过','Try Find failing cuts below. A three-chunk delivery can still lose an event.',
         '点击下方的「搜索异常切点」，试试分三次读取时会不会漏掉一条消息。'];
     }
   }
 }
 const [en,cn,detail,hint]=tips[delta?.kind||'match'];
 $('reason').textContent=choose(en,cn);$('explain').textContent=choose(detail,hint);
 const focus=delta?.index??0;
 const changedAt=delta?.kind==='changed'?firstChanged(base[focus],out[focus]):undefined;
 events('base',base,delta?.kind==='missing'?focus:-1,focus,changedAt);
 events('actual',out,delta && delta.kind!=='missing'?focus:-1,focus,changedAt);
 $('ref').textContent=model==='buffered'?choose('Restore parser','恢复原解析器'):choose('Try buffered parser','改用完整缓冲');
}
// Search belongs to one sweep. Keep imported boundaries intact while inspecting a hit.
function showPairs(){
 const found=recording?.pair;
 const bar=$('pair-search'), info=$('pair-info'), button=$('pair-action');
 const size=view.data.length;
 bar.hidden=(!found && !!recording?.active) || size<3 || size>pairLimit;
 if(bar.hidden)return;
 const total=(size-1)*(size-2)/2;
 if(found){
   const [a,b]=recording.cuts;
   info.textContent=choose('Cuts '+a+' and '+b+' · Found on try '+found.tried+' of '+total,
     '切点 '+a+' 和 '+b+' · 第 '+found.tried+' 次找到，共 '+total+' 组');
   if(view.model!==found.model)info.textContent=choose('Replaying cuts '+a+' and '+b,'正在重放切点 '+a+' 和 '+b);
   button.textContent=found.saved?choose('Restore recording','还原录制'):choose('Back to sweep','返回扫描');
 }else if(view.search){
   info.textContent=choose('Testing pairs','正在测试双切点')+' · '+view.search.tried+' / '+total;
   button.textContent=choose('Cancel','取消');
 }else{
   info.textContent=view.pairNote?choose(...view.pairNote):
     choose('Try three chunks · '+total+' possible splits','尝试分三次读取 · 共 '+total+' 种切法');
   button.textContent=choose('Find failing cuts','搜索异常切点');
   if(view.pairNote)button.textContent=choose('Search again','重新搜索');
 }
}
function leavePair(restore){
 const saved=recording.pair.saved;
 recording=saved;
 if(saved)saved.active=restore;
 run();
}
$('pair-action').onclick=async()=>{
 if(!view)return;
 if(recording?.pair){leavePair(true);return}
 if(recording?.active)return;
 const current=view, seq=job, {data,model}=view;
 if(current.search){
   current.search=null;
   current.pairNote=['Search stopped.','已停止搜索。'];
   showPairs();return;
 }
 const search=current.search={tried:0};
 const active=()=>job===seq && current.search===search;
 showPairs();
 let start=performance.now();
 const parse=async parts=>{
   if(performance.now()-start>12){
     showPairs();
     await new Promise(resolve=>setTimeout(resolve,0));
     start=performance.now();
   }
   if(!active())throw new Error('Search cancelled');
   if(parts.length===3)search.tried++;
   return adapters[model](parts);
 };
 try{
   const result=await check(data,parse,{pairs:true});
   if(!active())return;
   const hit=result.failures[0];
   if(hit){
     if(!Array.isArray(hit.cut))throw new Error('Invalid pair');
     recording={active:true,cuts:hit.cut,index:1,edge:'end',pair:{saved:recording,tried:result.pairs.tried,model}};
     run(current.cut);return;
   }
   current.pairNote=[result.pairs.total+' pairs tested · All match','已测试 '+result.pairs.total+' 组 · 全部一致'];
 }catch{
   if(active())current.pairNote=['Pair search failed.','双切点搜索失败。'];
 }finally{
   if(active()){current.search=null;showPairs()}
 }
};

function showReduction(delta){
 const bar=$('reduction'), button=$('reduce'), info=$('reduction-info');
 const original=recording?.original;
 bar.hidden=!!recording?.pair || !recording?.active || (!original && (!delta || recording.cuts.length<2));
 if(bar.hidden)return;
 button.disabled=!!view.reducing || !!view.reductionNote;
 if(original){
   const before=original.cuts.length+1, after=recording.cuts.length+1;
   button.textContent=choose('Restore recording','还原录制');
   info.textContent=choose(before+' → '+after+' chunks · Same bytes',before+' → '+after+' 块 · 字节内容不变');
   if(!recording.complete)info.textContent+=choose(' · Search limit reached',' · 已达搜索上限');
 }else{
   button.textContent=view.reducing?choose('Reducing…','精简中…'):choose('Reduce chunks','精简分块');
   info.textContent=view.reductionNote?choose(...view.reductionNote):
     choose('Keep the same output with fewer reads.','保留同样的错误输出，尝试减少读取次数。');
 }
}
$('reduce').onclick=async()=>{
 if(!recording?.active||!view||view.reducing)return;
 if(recording.original){
   recording=recording.original;
   run();return;
 }
 const seq=job, current=view, {data,model}=view;
 current.reducing=true;
 showReduction(true);
 let start=performance.now();
 const parse=async parts=>{
   if(performance.now()-start>12){
     await new Promise(resolve=>setTimeout(resolve,0));
     start=performance.now();
   }
   if(job!==seq)throw new Error('Recording changed');
   return adapters[model](parts);
 };
 try{
   const {minimized}=await check(data,parse,{cuts:recording.cuts,minimize:true});
   if(job!==seq)return;
   if(!minimized)throw new Error('Unstable result');
   if(minimized.cuts.length<recording.cuts.length){
     recording={original:recording,complete:minimized.complete,cuts:minimized.cuts,active:true,index:0,edge:'end'};
     run();return;
   }
   current.reductionNote=minimized.complete?
     ['Every remaining boundary matters.','每个剩余切点都影响输出。']:
     ['Search limit reached. No cuts removed.','已达搜索上限，未移除切点。'];
 }catch{
   current.reductionNote=['Could not confirm a smaller replay.','未能验证更短的复现。'];
 }finally{
   current.reducing=false;
   if(job===seq && view===current)showReduction(true);
 }
};

function jump(back){
 if(!view)return;
 if(recording?.active){recording.index+=back?-1:1;inspectChunk();return}
 const failures=view.cuts.filter(cut=>view.errors.has(cut));
 if(back)failures.reverse();
 view.cut=failures.find(n=>back?n<view.cut:n>view.cut)??failures[0];paint();
}
$('lang').onclick=()=>{zh=!zh;language()};
$('fixture').onchange=sample;
$('reset').onclick=()=>{if($('fixture').value==='own')$('fixture').value='tokens';sample()};
$('parser').onchange=()=>run();
$('record-mode').onclick=()=>{
 if(!recording || recording.active)return;
 recording.active=true;run();
};
$('scan-mode').onclick=()=>{
 if(!recording?.active)return;
 if(recording.pair){leavePair(false);return}
 const {index,edge,cuts}=recording;
 recording.active=false;
 // Start on the inspected edge, then keep each mode's position independently.
 run(scanCut??cuts[edge==='start'?index-1:index]??cuts[index]??cuts[index-1]);
};
for(const edge of ['start','end']){
 $(edge+'-edge').onclick=()=>{
   if(!view || !recording?.active)return;
   recording.edge=edge;inspectChunk();
 };
}
// Selection positions count normalized newlines. Map them back to the imported bytes.
function rawPosition(pos){
 let i=0;
 while(pos-->0 && i<raw.length){
   i+=raw[i]==='\r' && raw[i+1]==='\n'?2:1;
 }
 return i;
}
function edit(start,end,insert){
 extraCuts.clear();scanCut=null;
 raw=raw.slice(0,rawPosition(start))+insert+raw.slice(rawPosition(end));
 const wasRecorded=recording;
 recording=null;$('fixture').value='own';
 invalidate(wasRecorded?['Editing clears the recording. Run a single-cut sweep or reopen the file.','编辑后原分块已清除。可运行单切点扫描，或重新打开文件。']:undefined);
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
$('range').oninput=e=>{
 if(!view)return;
 const i=Number(e.target.value);
 if(recording?.active){recording.index=i;inspectChunk()}
 else{view.cut=view.cuts[i];paint()}
};
$('byte-number').onchange=e=>{
 if(!view || recording?.active)return;
 const field=e.target, cut=field.valueAsNumber;
 if(!field.validity.valid || !Number.isSafeInteger(cut)){
   field.value=view.cut;
   $('byte-error').textContent=choose('Enter a whole byte offset from 1 to '+field.max+'.','请输入 1 至 '+field.max+' 之间的整数字节偏移量。');
   return;
 }
 // Check just the requested split, including offsets outside the sample.
 const {data,model,base,cuts,errors}=view;
 const out=adapters[model](splitAt(data,cut));
 if(!cuts.includes(cut)){
   extraCuts.add(cut);
   cuts.push(cut);cuts.sort((a,b)=>a-b);
   if(difference(base,out))errors.add(cut);
 }
 view.cut=cut;
 paint(out);
};
$('byte-number').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('chunk-number').onchange=e=>{
 if(!view||!recording?.active)return;
 if(e.target.validity.valid && e.target.value)recording.index=e.target.valueAsNumber-1;
 inspectChunk();
};
$('chunk-number').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('prev').onclick=()=>jump(true); $('next').onclick=()=>jump(false);
$('ref').onclick=()=>{
 if(view.model==='buffered')$('parser').value=previous;
 else $('parser').value='buffered';
 run();
};
$('file').onclick=()=>$('upload').click();
$('upload').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;
 e.target.value='';
 const replay=/\.json$/i.test(file.name);
 const request=++job;
 try{
  if(file.size>(replay?replayLimit:65536))throw new Error();
  const data=new Uint8Array(await file.arrayBuffer());
  if(request!==job)return;
  let stream,cuts,offset=null;
  if(replay){
   const saved=readReplay(data);
   $('parser').value=saved.model;
   stream=saved.stream;offset=saved.cut;cuts=saved.cuts;
  }else{
   stream=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
  }
  $('fixture').value='own';use(stream,cuts);run(offset);
 }catch{
   if(request===job)invalidate(replay?['Choose a valid Chunkglass JSON replay.','请选择有效的 Chunkglass JSON 复现文件。']:
    ['Choose a UTF-8 text file up to 64 KiB.','请选择不超过 64 KiB 的 UTF-8 文本。']);
 }
};
$('export').onclick=()=>{
 if(!view)return;
 const {data,cut,model}=view;
 const report=recording?.active?
   {version:2,model,stream:raw,bytes:data.length,cuts:recording.cuts}:
   {version:1,model,cut,stream:raw,bytes:data.length,whole:view.base,split:adapters[model](splitAt(data,cut))};
 const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'});
 const link=document.createElement('a');
 link.href=URL.createObjectURL(blob);link.download='chunkglass-'+(report.version===2?'recorded':cut)+'.json';link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
document.querySelectorAll('.guide').forEach(b=>b.onclick=()=>$('help').showModal());
$('close').onclick=()=>$('help').close();
window.addEventListener('resize',drawRail);
// Only built-in fixtures can be selected by a shared URL.
const params=new URLSearchParams(location.search);
const preset=params.get('case');
if(preset==='recorded'||preset==='repeat'||Object.hasOwn(samples,preset))$('fixture').value=preset;
language();
if(preset==='repeat' && params.get('mode')==='sweep'){
 // Discover both offsets from the stream alone, without the recorded schedule.
 $('parser').value=repeated.model;
 use(repeated.stream);
 run();
}else sample();
