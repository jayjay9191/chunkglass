# Chunkglass

Find the byte boundary that makes a streaming parser duplicate, drop, or corrupt an event.

[Open the interactive demo](https://jayjay9191.github.io/chunkglass/) · [Offline HTML](https://github.com/jayjay9191/chunkglass/releases) · [简体中文](README.zh-CN.md)

[Split a UTF-8 character](https://jayjay9191.github.io/chunkglass/?case=utf8) · [Lose a line](https://jayjay9191.github.io/chunkglass/?case=multi) · [Double-count usage](https://jayjay9191.github.io/chunkglass/?case=usage)

[![Byte 22 produces four events instead of three in the early JSON parser](assets/preview.png)](https://jayjay9191.github.io/chunkglass/)

Imagine a Server-Sent Events (SSE) client that receives `data: {"text":"Hello"}` in one read and the blank line in the next. The JSON is already valid after byte 22. If the client emits it immediately and keeps the unfinished frame, it emits “Hello” again when the blank line arrives.

## Replay the bug

From a checkout of [jayjay9191/chunkglass](https://github.com/jayjay9191/chunkglass), run this with Node.js 20 or newer. No dependencies to install.

```sh
node cli.mjs --demo --cut 22
```

```text
FAIL  62 bytes, 3 events, 1/61 single cuts
  --cut 22  extra
```

Exit code `1` is intentional. The demo counts all three SSE data payloads, including `[DONE]`. Drop `--cut 22` to find the other failing boundaries.

To see the same failure in the browser, select **Chat tokens** and **Early JSON emission**. Run **Test byte boundaries**, move the cut to 22, and compare the two event lists. Switch to **Buffered reference** to see the duplicate disappear. You can also paste SSE text and export a replay.

The other two parser models decode UTF-8 independently per chunk or discard partial frames. The browser compares SSE `data` fields at single cuts. The reference dispatches on blank lines and ignores fields such as `id` and `retry`.

**Share a reproducer.** Open a UTF-8 SSE fixture (up to 64 KiB), move to the failing cut and select **Export replay**. On another device, choose **Open file** and select the exported JSON. Chunkglass restores the model and byte offset, then recomputes both outputs. It ignores any saved results when replaying.

The browser processes input locally. **Replay files include the entire stream and event text.** Redact secrets before testing. Use a file when exact line endings matter, as the clipboard can change them.

Large inputs use a deterministic sample of cuts in the browser. The lists show up to 60 events near the first difference and exports include all events. Use the CLI for a larger sweep or your own adapter.

## Run a browser failure in CI

Export a replay from the browser and use it with Node.js. Try the checked-in [byte 22 replay](examples/byte-22.json) first.

```sh
node cli.mjs --replay examples/byte-22.json
node cli.mjs --replay examples/byte-22.json --adapter examples/parser.mjs --json
```

The first command reproduces the extra event with the browser model (exit 1). The second one feeds identical bytes to the [example parser](examples/parser.mjs) and passes (exit 0). It compares that parser's two-packet result with **its own** whole-input result. It checks just this cut. Use a fixture for a full sweep.

Replace the example JSON with your export (up to 2 MiB). Saved outputs are ignored. Only an explicit `--adapter` on the command line can load a local module. Keep your inputs private and use only trusted adapters. The CLI's `--json` output is a summary without the stream. It cannot be used as a browser replay.

For an offline lab, download `chunkglass.html` from [Releases](https://github.com/jayjay9191/chunkglass/releases), or run `npm run offline` and open `dist/chunkglass.html`. No server, package install or API key is needed.

## Check your parser

```sh
node cli.mjs examples/parser.mjs examples/fixture.sse
node cli.mjs examples/parser.mjs examples/fixture.sse --limit 3 --json
node cli.mjs examples/parser.mjs examples/fixture.sse --cut bytewise
```

The [example adapter](examples/parser.mjs) emits two identical whale tokens and stops at `[DONE]`. Both tokens must survive every split.

Supply a local module that exports a default function or a named `parse`. Each call receives `Uint8Array[]` and returns `string[]` or `Promise<string[]>`. Create fresh parser state per call, feed each chunk in order, and return the ordered events. For structured output, serialize the fields you want to compare into stable strings. To replay a failure, use the same fixture bytes and the reported `--cut` value.

**Run only trusted adapters.** Node runs them with your permissions, including filesystem and network access. The CLI's JSON report lists counts, offsets and failure kinds without embedding fixture contents or emitted events.

## What a pass means

- The CLI uses the parser's output on the whole file as the baseline. It must be a nonempty array of strings. Fixtures can contain **2–65,536 bytes**.
- A single cut after byte `N` produces two chunks. For `L` bytes there are `L − 1` such cuts. The CLI tests all of them up to a default limit of 2,048. Above that limit it samples deterministically. It also runs one separate trial with one byte per chunk.
- `--limit N` changes the single-cut budget. `--cut N` or `--cut bytewise` runs only the requested trial against the baseline. Use either `--limit` or `--cut`.
- Exit codes are `0` for agreement, `1` for differences and `2` when the check cannot run. The JSON field `exhaustiveSingleCuts` describes single cuts only. Even full single-cut coverage leaves other multi-chunk partitions untested.

A parser can be consistently wrong. If you know the correct events, supply them to `check` so it also checks the whole-input result. Run this as an ES module from the repository root.

```js
import { readFile } from 'node:fs/promises';
import { check } from './chunkglass.mjs';
import parse from './examples/parser.mjs';

const input = await readFile('examples/fixture.sse');
const report = await check(input, parse, { expected: ['🐋', '🐋'] });
console.log(report.failures); // []
```

## A real SSE regression

[whale_girl #310](https://github.com/Banan1cee/whale_girl/pull/310) fixed a client that consumed incomplete frames. An offline check exercised the original and patched clients using a synthetic 174-byte stream with two identical `鲸🐋` deltas, three usage tokens each, LF separators and a final `[DONE]`. The adapter recorded both text and usage.

| Client | Failing byte offsets (173 tested) | Text pieces, bytewise | Usage total, bytewise |
| --- | --- | ---: | ---: |
| [Before](https://github.com/Banan1cee/whale_girl/blob/5a5e9fb0265613e670b5641d0bc0a6e71a16d7ed/src/llm/client.js) | 78, 79, 158, 159 | 6 | 18 |
| [After](https://github.com/Banan1cee/whale_girl/blob/493de2eddf2d9c91baa46be463cea3eff92af9e9/src/llm/client.js) | None | 2 | 6 |

The built-in demo uses a smaller synthetic fixture and a deliberately faulty parser. The table reports the separate check against the upstream client code.
