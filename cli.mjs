#!/usr/bin/env node
import { fork } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { adapters, check, samples } from './chunkglass.mjs';

const help = `Usage
  chunkglass --demo [options]
  chunkglass [options] adapter.mjs fixture.sse

  --cut N|bytewise   Replay only this split after N bytes or one byte at a time
  --limit N          Sample up to N single cuts (default 2048), plus bytewise
  --json             Print one JSON report
  --help             Show this help

Use --cut or --limit, never both. Fixtures must be 2 to 65536 bytes.
A local adapter exports default or parse, takes Uint8Array[] and returns
string[] or Promise<string[]>. Run only trusted adapters. They execute
as local Node.js code with your permissions and can access the network.

Exit codes: 0 passed, 1 differences (expected for --demo), 2 cannot check.`;

function options(args) {
  const files = [], settings = {};
  let demo = false, json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      files.push(...args.slice(i + 1));
      break;
    }
    if (arg === '--demo' && !demo) demo = true;
    else if (arg === '--json' && !json) json = true;
    else if (arg === '--limit' || arg === '--cut') {
      if (settings.cut !== undefined || settings.limit !== undefined) return;
      const value = args[++i];
      if (arg === '--cut' && value === 'bytewise') settings.cut = value;
      else if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) {
        settings[arg.slice(2)] = Number(value);
      } else return;
    } else if (!arg || arg.startsWith('-')) return;
    else files.push(arg);
  }
  if (files.length !== (demo ? 0 : 2)) return;
  return { demo, files, settings, json };
}

async function run({ demo, files, settings }) {
  let input = Buffer.from(samples.tokens), parse = adapters.eager;
  const [adapter, fixture] = files;
  if (!demo) {
    try {
      const info = statSync(fixture);
      if (!info.isFile() || info.size < 2 || info.size > 65536) {
        return { error: 'Expected a regular fixture file of 2 to 65536 bytes.' };
      }
      input = readFileSync(fixture);
    } catch { return { error: 'Cannot read the fixture.' }; }
  }
  if (typeof settings.cut === 'number' && settings.cut >= input.length) {
    return { error: 'Cut must be smaller than the fixture byte length.' };
  }
  if (!demo) {
    try {
      const mod = await import(pathToFileURL(resolve(adapter)).href);
      parse = typeof mod.default === 'function' ? mod.default : mod.parse;
    } catch { return { error: 'Cannot load the local adapter.' }; }
    if (typeof parse !== 'function') return { error: 'Export a default function or a named parse function.' };
  }
  try {
    const result = await check(input, parse, settings);
    return { ...result, failures: result.failures.map(({ cut, kind }) => ({ cut, kind })) };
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

function print(result, json) {
  process.exitCode = result.error ? 2 : result.failures.length ? 1 : 0;
  if (json) console.log(JSON.stringify(result));
  else if (result.error) console.error('Chunkglass: ' + result.error);
  else {
    const { bytes, events, singleCuts, bytewise, failures } = result;
    const status = failures.length ? 'FAIL' : 'PASS';
    console.log(`${status}  ${bytes} bytes, ${events} events, ${singleCuts}/${bytes - 1} single cuts` +
      (bytewise ? ', bytewise' : ''));
    for (const { cut, kind } of failures) console.log(`  --cut ${cut}  ${kind}`);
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
