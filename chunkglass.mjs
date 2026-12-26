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

// The three intentionally faulty adapters illustrate common classes of bugs.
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
  buffered(chunks) {
    const dec = decoder();
    const text = chunks.map(c=>dec.decode(c,{stream:true})).join('') + dec.decode();
    return dataFrames(text);
  },
};

// Version 1 browser replays are data. Never take output, module paths or code from a report.
export const replayLimit = 2 * 1024 * 1024;
export function readReplay(buffer) {
  if (!(buffer instanceof Uint8Array) || buffer.byteLength > replayLimit)
    throw new RangeError('Expected up to 2 MiB of replay data');
  const report = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  const {version,stream,model,cut,bytes:size} = report ?? {};
  if (version !== 1 || typeof stream !== 'string' || typeof model !== 'string' ||
      !Object.hasOwn(adapters,model) || !Number.isSafeInteger(cut) || cut < 1 ||
      !Number.isSafeInteger(size) || size <= cut || size > 65536 ||
      stream.length > size || bytes(stream).length !== size || /[\uD800-\uDFFF]/u.test(stream))
    throw new TypeError('Invalid Chunkglass replay');
  return {stream,model,cut};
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

// User adapters may be asynchronous. We only retain offsets, never their output.
export async function check(input, parse, {limit=2048,expected,bytewise=true,cut:only}={}) {
  const raw=bytes(input);
  if (raw.length<2) throw new RangeError('Need at least two bytes');
  if (raw.length>65536) throw new RangeError('Isolate a fixture of at most 65536 bytes');
  if (only!==undefined && only!=='bytewise' && (!Number.isSafeInteger(only) || only<1 || only>=raw.length))
    throw new RangeError('Cut outside stream');
  const cuts=only===undefined ? offsets(raw.length,limit) : only==='bytewise' ? [] : [only];
  if (only!==undefined) bytewise=only==='bytewise';
  const baseline=validate(await parse([raw.slice()]));
  const ref=expected===undefined ? baseline : validate(expected);
  if (!ref.length) throw new Error('No baseline events. Check the fixture and adapter.');
  const failures=[];
  async function trial(parts,cut) {
    let result;
    try { result=await parse(parts); }
    catch { failures.push({cut,kind:'threw'}); return; }
    let actual;
    try { actual=validate(result); }
    catch { failures.push({cut,kind:'invalid'}); return; }
    const diff=difference(ref,actual);
    if(diff) failures.push({cut,...diff});
  }
  const first=difference(ref,baseline);
  if(first) failures.push({cut:'whole',...first});
  for (const cut of cuts) await trial(splitAt(raw,cut),cut);
  if (bytewise) await trial(Array.from(raw,b=>Uint8Array.of(b)),'bytewise');
  return {bytes:raw.length,events:ref.length,singleCuts:cuts.length,
    exhaustiveSingleCuts:cuts.length===raw.length-1,bytewise,failures};
}
