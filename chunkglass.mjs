// One input, many delivery schedules. The transport never owns the oracle.
const encoder = new TextEncoder();
export function bytes(value) {
  if (typeof value === 'string') return encoder.encode(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  throw new TypeError('Expected a string or Uint8Array');
}

// Data-only SSE reference for the demos. Blank lines dispatch, EOF alone does not.
export function dataFrames(text) {
  return decodedFrames(text.replace(/^\uFEFF/, ''));
}
// A complete stream may start with a BOM. Later frames must retain any U+FEFF.
function decodedFrames(text) {
  const out = [];
  let lines = [];
  for (const line of text.split(/\r\n|\r|\n/).slice(0,-1)) {
    if (line === '') {
      if (lines.length) out.push(lines.join('\n'));
      lines = [];
    } else if (line === 'data') lines.push('');
    else if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /,''));
  }
  return out;
}
export const samples = {
  tokens: 'data: {"text":"Hello"}\n\ndata: {"text":" 🐋"}\n\ndata: [DONE]\n\n',
  usage: 'data: {"usage":{"total_tokens":3}}\r\n\r\ndata: [DONE]\r\n\r\n',
  utf8: 'data: {"text":"杭州 · café 🐋"}\n\ndata: [DONE]\n\n',
  multi: ': keep-alive\r\ndata: one\r\ndata: two\r\n\r\ndata: one\r\ndata: two\r\n\r\n',
};

// Keep BOM handling independent of UTF-8 chunk boundaries.
const decoder = () => new TextDecoder('utf-8', { ignoreBOM: true });

// The intentionally faulty adapters illustrate common classes of bugs.
export const adapters = {
  eager(chunks) {
    const out = [], dec = decoder();
    let pending = '', trailing = '', atStart = true;
    let probed = 0, probeDone = false;
    for (const chunk of chunks) {
      let part = dec.decode(chunk, { stream: true });
      if (!part) continue;
      if (atStart) part = part.replace(/^\uFEFF/, '');
      atStart = false;
      // Scan only new text and a possible line ending from the preceding read.
      // A CRLF must not backtrack into two separate line endings.
      const frames = (trailing + part).split(/(?:\r\n|\r(?!\n)|\n){2}/);
      pending += part;
      if (frames.length > 1) {
        out.push(...decodedFrames(pending));
        pending = frames.at(-1);
        probeDone = false;
        probed = 0;
      }
      trailing = frames.at(-1).match(/(?:\r\n|\r|\n)$/)?.[0] ?? '';
      if (!pending || probeDone) continue;

      // Bound speculative rescans of long bytewise input. After one fixture's
      // worth of work, make a final attempt at the next line ending.
      if (probed >= 65536) {
        if (!trailing) continue;
        probeDone = true;
      }
      probed += pending.length;
      for (const value of decodedFrames(pending + '\n\n')) {
        // Intentional bug: emitting a JSON prefix before the blank line.
        try { JSON.parse(value); out.push(value); probeDone = true; } catch {}
      }
    }
    return out;
  },
  lossy(chunks) {
    const dec = decoder();
    return dataFrames(chunks.map(c => dec.decode(c)).join(''));
  },
  reset(chunks) {
    const dec = decoder();
    return chunks.flatMap((c, i) => i ? decodedFrames(dec.decode(c)) : dataFrames(dec.decode(c)));
  },
  dedupe(chunks) {
    // Intentional bug: equal complete reads need not be retransmissions.
    const kept = chunks.filter((chunk,i)=>{
      const previous = chunks[i-1];
      return !previous || chunk.at(-1)!==10 || chunk.at(-2)!==10 ||
        chunk.length!==previous.length || !chunk.every((b,n)=>b===previous[n]);
    });
    return adapters.buffered(kept);
  },
  buffered(chunks) {
    const dec = decoder();
    const text = chunks.map(c=>dec.decode(c,{stream:true})).join('') + dec.decode();
    return dataFrames(text);
  },
};

export const recorded = {stream:samples.tokens, model:'eager', cuts:[8,22,23,24,44,45]};

export const repeated = {
  stream:'data: {"text":"same"}\n\n'.repeat(2)+'data: [DONE]\n\n',
  model:'dedupe', cuts:[23,46],
};

function validCuts(cuts, size) {
  if (!Array.isArray(cuts) || cuts.length >= size) return false;
  let last = 0;
  for (const cut of cuts) {
    if (!Number.isSafeInteger(cut) || cut <= last || cut >= size) return false;
    last = cut;
  }
  return true;
}

export function splitAtCuts(data, cuts) {
  if (!validCuts(cuts, data.length)) throw new RangeError('Invalid recorded cuts');
  const chunks = [];
  let start = 0;
  for (const end of cuts) {
    chunks.push(new Uint8Array(data.subarray(start,end)));
    start = end;
  }
  chunks.push(new Uint8Array(data.subarray(start)));
  return chunks;
}

// Read the bytes seen by the consumer, including a leading UTF-8 BOM.
// A capture owns the supplied reader. It never fetches a URL or writes a file.
export async function capture(body, {model='buffered'}={}) {
  if (typeof model !== 'string' || !Object.hasOwn(adapters,model))
    throw new TypeError('Unknown parser model');
  const buffer = new Uint8Array(65536), cuts = [];
  let size = 0;
  const reader = body.getReader();
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || !value.length)
        throw new TypeError('Expected nonempty Uint8Array chunks');
      if (size + value.length > buffer.length)
        throw new RangeError('Capture exceeds 65536 bytes');
      if (size) cuts.push(size);
      buffer.set(value,size);
      size += value.length;
    }
  } catch (error) {
    // Cancelling a tee branch can wait for the other consumer indefinitely.
    reader.cancel().catch(()=>{});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (size < 2) throw new RangeError('Need at least two bytes');
  const stream = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,size));
  return {version:2,model,stream,bytes:size,cuts};
}

// Replays contain data only. Never trust embedded output, module paths or code.
export const replayLimit = 2 * 1024 * 1024;
export function readReplay(buffer) {
  if (!(buffer instanceof Uint8Array) || buffer.byteLength > replayLimit)
    throw new RangeError('Expected up to 2 MiB of replay data');
  const report = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  const {version,stream,model,cut,cuts,bytes:size} = report ?? {};
  if (typeof stream !== 'string' || typeof model !== 'string' || !Object.hasOwn(adapters,model) ||
      !Number.isSafeInteger(size) || size < 2 || size > 65536 ||
      stream.length > size || bytes(stream).length !== size || /[\uD800-\uDFFF]/u.test(stream))
    throw new TypeError('Invalid Chunkglass replay');
  if (version === 1 && cuts === undefined && Number.isSafeInteger(cut) && cut >= 1 && cut < size)
    return {stream,model,cut};
  if (version === 2 && cut === undefined && validCuts(cuts,size))
    return {stream,model,cuts};
  throw new TypeError('Invalid Chunkglass replay');
}

export function offsets(length, limit = 2048) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid cut limit');
  const count = Math.min(length-1,limit);
  return Array.from({length:count},(_,i)=> count===1 ? Math.floor(length/2)
    : 1+Math.floor(i*(length-2)/(count-1)));
}
export function splitAt(input, cut) {
  if (!Number.isSafeInteger(cut) || cut < 1 || cut >= input.length) throw new RangeError('Cut outside stream');
  // Separate buffers keep a parser that mutates a chunk from changing later runs.
  return [new Uint8Array(input.subarray(0,cut)),new Uint8Array(input.subarray(cut))];
}
function validate(out) {
  if (!Array.isArray(out) || !Array.from(out).every(v=>typeof v==='string'))
    throw new TypeError('Parser must return an array of strings');
  return out.slice();
}
export function difference(expected, actual) {
  for(let i=0;i<Math.max(expected.length,actual.length);i++) {
    if (expected[i]!==actual[i]) return {
      index:i, kind:actual.length>expected.length?'extra':
        actual.length<expected.length?'missing':'changed'
    };
  }
  return null;
}

// Remove boundaries, never bytes. An equally long list with a different
// payload is not the same failure. Keep parser inputs isolated on every run.
async function reduceCuts(raw, parse, initial, baseline, target) {
  let cuts = initial.slice(), trials = 0, work = 0, complete = false;
  async function matches(candidate, expected) {
    trials++;
    work += candidate.length + 1;
    const parts = splitAtCuts(raw,candidate);
    try {
      return !difference(expected,validate(await parse(parts)));
    } catch {
      return false;
    }
  }
  // Try removing large groups first, then individual cuts. Restart after
  // every success because two neighboring chunks now form a different read.
  let groups = 2;
  search: while (cuts.length > 1) {
    const width = Math.ceil(cuts.length/groups);
    for (let end = cuts.length; end > 0;) {
      // Reserve three calls to verify both original runs and the result.
      if (trials >= 93 || work >= 400000) break search;
      const start = Math.floor((end-1)/width)*width;
      const candidate = cuts.slice(0,start).concat(cuts.slice(end));
      if (await matches(candidate,target)) {
        cuts = candidate;
        groups = Math.max(2,groups-1);
        continue search;
      }
      end = start;
    }
    if (width === 1) { complete = true; break; }
    groups = Math.min(cuts.length,groups*2);
  }
  if (!await matches([],baseline) || !await matches(initial,target) ||
      !await matches(cuts,target)) return null;
  return {cuts,trials,complete:complete || cuts.length===1};
}


// Pair search is quadratic. Bound the worst case at 522,753 deliveries.
export const pairLimit = 1024;

// User adapters may be asynchronous. We only retain offsets, never their output.
export async function check(input, parse, options={}) {
  const {limit=2048,expected,cut:only,cuts:schedule} = options;
  const recordedTrial = schedule !== undefined;
  if (options.pairs!==undefined && typeof options.pairs!=='boolean') throw new RangeError('Expected a boolean for pairs');
  const pairs = options.pairs === true;
  if (pairs && (only!==undefined || recordedTrial || options.limit!==undefined || options.bytewise!==undefined))
    throw new RangeError('Use pair search on its own');
  if (options.minimize && !recordedTrial) throw new RangeError('Minimization needs recorded cuts');
  const raw=bytes(input);
  if (raw.length<2) throw new RangeError('Need at least two bytes');
  if (pairs && (raw.length<3 || raw.length>pairLimit))
    throw new RangeError('Pair search needs 3 to ' + pairLimit + ' bytes');
  if (raw.length>65536) throw new RangeError('Isolate a fixture of at most 65536 bytes');
  if (only!==undefined && only!=='bytewise' && (!Number.isSafeInteger(only) || only<1 || only>=raw.length))
    throw new RangeError('Cut outside stream');
  if (recordedTrial && (only!==undefined || options.limit!==undefined ||
      options.bytewise!==undefined || !validCuts(schedule,raw.length)))
    throw new RangeError('Use an increasing list of byte offsets without other cut options');
  const recordedCuts = recordedTrial ? schedule.slice() : null;
  const cuts = pairs || recordedTrial || only==='bytewise' ? [] :
    only===undefined ? offsets(raw.length,limit) : [only];
  const bytewise = !pairs && !recordedTrial && (only===undefined ? options.bytewise!==false : only==='bytewise');
  const baseline=validate(await parse([raw.slice()]));
  const ref=expected===undefined ? baseline : validate(expected);
  if (!ref.length) throw new Error('No baseline events. Check the fixture and adapter.');
  const failures=[];
  let minimized;
  async function trial(parts,cut) {
    let result;
    try { result=await parse(parts); }
    catch { failures.push({cut,kind:'threw'}); return; }
    let actual;
    try { actual=validate(result); }
    catch { failures.push({cut,kind:'invalid'}); return; }
    const diff=difference(ref,actual);
    if(diff) {
      failures.push({cut,...diff});
      if (options.minimize && !first && recordedCuts.length)
        minimized = await reduceCuts(raw,parse,recordedCuts,baseline,actual);
    }
  }
  const first=difference(ref,baseline);
  if(first) failures.push({cut:'whole',...first});
  let tried = 0;
  if (pairs && !first) {
    // Generate one delivery at a time. The first counterexample is replayable with --cuts.
    search: for (let a=1; a<raw.length-1; a++) {
      for (let b=a+1; b<raw.length; b++) {
        const pair = [a,b];
        await trial(splitAtCuts(raw,pair),pair);
        tried++;
        if (failures.length) break search;
      }
    }
  }
  if (recordedTrial) await trial(splitAtCuts(raw,recordedCuts),'recorded');
  for (const cut of cuts) await trial(splitAt(raw,cut),cut);
  if (bytewise) await trial(Array.from(raw,b=>Uint8Array.of(b)),'bytewise');
  return {bytes:raw.length,events:ref.length,singleCuts:cuts.length,
    exhaustiveSingleCuts:cuts.length===raw.length-1,bytewise,failures,
    ...(pairs ? {pairs:{tried,total:(raw.length-1)*(raw.length-2)/2}} : {}),
    ...(recordedTrial ? {cuts:recordedCuts} : {}),
    ...(minimized!==undefined ? {minimized} : {})};
}
