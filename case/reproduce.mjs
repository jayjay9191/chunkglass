// node case/reproduce.mjs /trusted/whale_girl-before /trusted/whale_girl-after > results.json
// Supply two trusted local checkout roots. No clone, install, server or API key is needed.
import {createHash} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {check} from '../chunkglass.mjs';

const before = '5a5e9fb0265613e670b5641d0bc0a6e71a16d7ed';
const after = '493de2eddf2d9c91baa46be463cea3eff92af9e9';
const hashes = {
  [before]: 'adcb23dda8cb8844c66e83ebc9c4d8e82d98d557e069ca5578b46f58a10a2455',
  [after]: '895f2dc56817ee3a27c12f93a467cecfd8006e87ae0c4003fcb47d8dbdd74b3b',
};
const files = [
  'src/llm/client.js', 'src/infra/config.js', 'src/infra/platform.js',
  'src/infra/jsonFile.js', 'src/infra/atomicFile.js', 'src/infra/configValues.js',
  'src/infra/errors.js', 'src/infra/redact.js', 'src/infra/privacy.js',
  'src/llm/modelCapabilities.js',
];
const require = createRequire(import.meta.url);
const delta = 'data: {"choices":[{"delta":{"content":"鲸🐋"}}],"usage":{"total_tokens":3}}\n\n';
const stream = delta.repeat(2) + 'data: [DONE]\n\n';

// Check the entire client dependency set before loading either revision. Accept CRLF checkouts.
function verify(directory, revision) {
  const root = realpathSync(directory);
  const digest = createHash('sha256');
  for (const name of files) {
    const path = join(root, name);
    if (require.resolve(path.slice(0, -3)) !== path) throw new Error();
    digest.update(name + '\0' + readFileSync(path, 'utf8').replace(/\r\n/g, '\n') + '\0');
  }
  if (digest.digest('hex') !== hashes[revision]) throw new Error();
  return join(root, files[0]);
}

// Preserve delivery boundaries and let StringDecoder buffer partial UTF-8 characters.
function response(chunks) {
  let decoder;
  return {
    statusCode: 200,
    destroy() {},
    setEncoding(encoding) { decoder = new StringDecoder(encoding); },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        const text = decoder.write(chunk);
        if (text) yield text;
      }
      const rest = decoder.end();
      if (rest) yield rest;
    },
  };
}

async function measure(file, revision) {
  const {DeepSeekClient} = require(file);
  const result = {revision, cuts: []};
  const report = await check(stream, async chunks => {
    const client = new DeepSeekClient({logger: null, config: {
      provider: 'deepseek', env: {}, readOnly: true, paths: {}, persona: {name: '鲸鲸'},
      deepseek: {model: 'deepseek-chat', apiKey: 'offline-only', thinking: false},
    }});
    client._caps = {}; // Ignore any local model settings.
    client._open = async () => ({req: {destroy() {}}, res: response(chunks)});
    const sample = {pieces: [], usage: 0};
    client._recordUsage = json => { sample.usage += json.usage.total_tokens; };
    for await (const piece of client.stream({turns: []})) sample.pieces.push(piece);
    if (chunks.length === 1) result.whole = sample;
    else if (chunks.length === 2) result.cuts.push({cut: chunks[0].length, ...sample});
    else result.bytewise = sample;
    return [...sample.pieces, String(sample.usage)];
  }, {expected: ['鲸🐋', '鲸🐋', '6']});
  if (!result.whole || !result.bytewise || result.cuts.length !== report.bytes - 1) throw new Error();
  result.failures = report.failures.map(f => f.cut).filter(Number.isInteger);
  return result;
}

const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error('Usage: node case/reproduce.mjs <trusted-before-root> <trusted-after-root>');
  console.error('Before:', before, '\nAfter: ', after);
  process.exitCode = 2;
} else {
  try {
    const oldFile = verify(args[0], before);
    const newFile = verify(args[1], after);
    console.log(JSON.stringify({
      stream, bytes: Buffer.byteLength(stream),
      before: await measure(oldFile, before), after: await measure(newFile, after),
    }));
  } catch {
    console.error('Reproduction failed. Check both trusted source revisions and their order.');
    process.exitCode = 1;
  }
}
