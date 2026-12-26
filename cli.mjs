#!/usr/bin/env node
import { fork } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { adapters, check, samples, readReplay, replayLimit, pairLimit } from './chunkglass.mjs';

const help = `Usage
  chunkglass --demo [options]
  chunkglass --replay file.json [--adapter trusted.mjs] [--minimize] [--json]
  chunkglass [options] adapter.mjs fixture.sse

  --cut N|bytewise   Replay only this split after N bytes or one byte at a time
  --cuts N,M,...     Replay one delivery split after those exact byte offsets
  --pairs            Try every pair of cuts until a failure (3 to ${pairLimit} bytes)
  --limit N          Sample up to N single cuts (default 2048), plus bytewise
  --minimize         Try fewer boundaries for --cuts or a v2 replay (up to 96 extra calls)
  --json             Print one JSON report
  --help             Show this help

A replay runs only its saved delivery (v1 or v2 JSON, up to 2 MiB).
Use --adapter to test a trusted local parser on the same bytes and chunks.
Use only one of --cut, --cuts and --limit. Fixtures must be 2 to 65536 bytes.
A local adapter exports default or parse, takes Uint8Array[] and returns
string[] or Promise<string[]>. Run only trusted adapters. They execute
as local Node.js code with your permissions and can access the network.

Exit codes: 0 passed, 1 differences (expected for --demo), 2 cannot check.`;

function options(args) {
  const files = [], settings = {};
  let demo = false, json = false, minimize = false, replay, adapter;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      files.push(...args.slice(i + 1));
      break;
    }
    if (arg === '--demo' && !demo) demo = true;
    else if (arg === '--pairs' && !Object.keys(settings).length) settings.pairs = true;
    else if (arg === '--json' && !json) json = true;
    else if (arg === '--minimize' && !minimize) minimize = true;
    else if (arg === '--replay' || arg === '--adapter') {
      const value = args[++i];
      if (!value || value.startsWith('-')) return;
      if (arg === '--replay' && !replay) replay = value;
      else if (arg === '--adapter' && !adapter) adapter = value;
      else return;
    } else if (arg === '--limit' || arg === '--cut' || arg === '--cuts') {
      if (Object.keys(settings).length) return;
      const value = args[++i];
      if (arg === '--cuts') {
        const parts = value?.split(',');
        if (!parts?.every(n => /^[1-9]\d{0,4}$/.test(n))) return;
        const cuts = parts.map(Number);
        if (cuts.some((n, i) => i > 0 && n <= cuts[i-1])) return;
        settings.cuts = cuts;
      } else if (arg === '--cut' && value === 'bytewise') settings.cut = value;
      else if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) {
        settings[arg.slice(2)] = Number(value);
      } else return;
    } else if (!arg || arg.startsWith('-')) return;
    else files.push(arg);
  }
  if (minimize && !replay && !settings.cuts) return;
  if (replay) {
    if (demo || files.length || Object.keys(settings).length) return;
    return {demo, files:adapter ? [adapter] : [], settings, json, replay, minimize};
  }
  if (adapter || files.length !== (demo ? 0 : 2)) return;
  return { demo, files, settings, json, minimize };
}

async function run({ demo, files, settings, replay, json, minimize }) {
  let input = Buffer.from(samples.tokens), parse = adapters.eager;
  const [adapter, fixture] = files;
  let source;
  if (replay) {
    try {
      const info = statSync(replay);
      if (!info.isFile() || info.size > replayLimit) throw new Error();
      const saved = readReplay(readFileSync(replay));
      input = Buffer.from(saved.stream);
      settings = saved.cuts ? {cuts:saved.cuts} : {cut:saved.cut};
      parse = adapters[saved.model];
      source = {model:adapter ? 'custom' : saved.model, ...settings};
    } catch { return { error:'Expected a valid Chunkglass replay file up to 2 MiB.' }; }
  } else if (!demo) {
    try {
      const info = statSync(fixture);
      if (!info.isFile() || info.size < 2 || info.size > 65536) {
        return { error: 'Expected a regular fixture file of 2 to 65536 bytes.' };
      }
      input = readFileSync(fixture);
    } catch { return { error: 'Cannot read the fixture.' }; }
  }
  if (settings.pairs && (input.length < 3 || input.length > pairLimit))
    return { error:'Pair search needs a fixture of 3 to ' + pairLimit + ' bytes.' };
  if (minimize) {
    if (!settings.cuts) return {error:'Use --minimize with --cuts or a version 2 recording.'};
    settings.minimize = true;
  }
  if (settings.cuts?.at(-1) >= input.length ||
      (typeof settings.cut === 'number' && settings.cut >= input.length)) {
    return { error: 'Cut must be smaller than the fixture byte length.' };
  }
  if (adapter) {
    try {
      const mod = await import(pathToFileURL(resolve(adapter)).href);
      parse = typeof mod.default === 'function' ? mod.default : mod.parse;
    } catch { return { error: 'Cannot load the local adapter.' }; }
    if (typeof parse !== 'function') return { error: 'Export a default function or a named parse function.' };
  }
  try {
    const result = await check(input, parse, settings);
    if (source) {
      result.replay = source;
      delete result.cuts;
    }
    // Keep the JSON contract stable. Human reports use the same event numbers as the browser.
    if (json) result.failures = result.failures.map(({ cut, kind }) => ({ cut, kind }));
    return result;
  } catch {
    return { error: 'Check failed. The whole input must produce a nonempty array of strings.' };
  }
}

// Keep adapter logs, direct writes to stdio and uncaught exception text out of
// reports. This is output isolation only. The adapter still has local privileges.
function isolatedRun(config) {
  return new Promise(resolve => {
    const failed = () => resolve({ error: 'Adapter process stopped before returning a report.' });
    const child = fork(new URL(import.meta.url), ['--worker'], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [],
    });
    child.once('error', failed);
    child.once('exit', failed);
    child.on('message', message => {
      if (message?.type === 'chunkglass:report') resolve(message.report);
    });
    child.send(config);
  });
}

function describeFailure({ kind, index }) {
  return index === undefined ? kind : kind + '  first difference at event ' + (index + 1);
}

function print(result, json) {
  process.exitCode = result.error ? 2 : result.failures.length ? 1 : 0;
  if (json) console.log(JSON.stringify(result));
  else if (result.error) console.error('Chunkglass: ' + result.error);
  else {
    const { bytes, events, singleCuts, bytewise, failures } = result;
    if (result.pairs) {
      const {tried,total} = result.pairs;
      console.log((failures.length ? 'FAIL' : 'PASS') + '  ' + bytes + ' bytes, ' +
        events + ' events, ' + tried + '/' + total + ' pairs of cuts');
      for (const f of failures) {
        const hint = Array.isArray(f.cut) ? '--cuts ' + f.cut.join(',') : f.cut;
        console.log('  ' + hint + '  ' + describeFailure(f));
      }
      return;
    }
    const cuts = result.replay?.cuts ?? result.cuts;
    if (cuts) {
      const count = cuts.length + 1;
      const status = failures.length ? 'FAIL' : 'PASS';
      const model = result.replay ? ' (' + result.replay.model + ')' : '';
      console.log(status + '  ' + bytes + ' bytes, ' + events + ' events, ' +
        count + ' recorded chunk' + (count===1?'':'s') + model);
      if (cuts.length && cuts.length <= 32)
        console.log('  --cuts ' + cuts.join(','));
      for (const f of failures) console.log('  recorded  ' + describeFailure(f));
      if (result.minimized === null) console.log('  Output changed on retry. No reduced replay.');
      if (result.minimized) {
        const {cuts:kept, complete} = result.minimized;
        const hint = kept.length <= 32 ? '  --cuts ' + kept.join(',') : '  See --json for offsets';
        console.log('  ' + count + ' → ' + (kept.length+1) + ' chunks' + hint);
        if (!complete) console.log('  Reached the search limit. More cuts may be removable.');
      }
      return;
    }
    if (result.replay) console.log(`Replay  ${result.replay.model}, cut after byte ${result.replay.cut}`);
    const status = failures.length ? 'FAIL' : 'PASS';
    console.log(`${status}  ${bytes} bytes, ${events} events, ${singleCuts}/${bytes - 1} single cuts` +
      (bytewise ? ', bytewise' : ''));
    for (const failure of failures) console.log('  --cut ' + failure.cut + '  ' + describeFailure(failure));
  }
}

const args = process.argv.slice(2);
if (args[0] === '--worker' && process.send) {
  process.once('message', async config => {
    const report = await run(config);
    process.send({ type: 'chunkglass:report', report }, () => process.exit(0));
  });
} else if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log(help);
} else {
  const config = options(args);
  if (!config) {
    print({ error: 'Invalid arguments. Run chunkglass --help for usage.' }, args.includes('--json'));
  } else {
    const result = config.demo ? await run(config) : await isolatedRun(config);
    print(result, config.json);
  }
}
