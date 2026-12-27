# Chunkglass

Record how an SSE response reached your parser. Replay the same bytes, in the same chunks, in a browser or in CI.

[**Try the three-chunk failure**](https://jayjay9191.github.io/chunkglass/?case=repeat&mode=sweep) · [Download the offline HTML](https://github.com/jayjay9191/chunkglass/releases/latest) · [简体中文](README.zh-CN.md)

[How did 6 tokens turn into 18?](https://jayjay9191.github.io/chunkglass/case/) Compare a real client before and after the fix at all 173 byte boundaries.

## Every single split passes. One event still goes missing.

Two consecutive messages say `same`. Both are valid. This deliberately faulty parser mistakes a chunk ending in `\n\n` for a retry if it matches the previous chunk byte for byte.

| Delivery of the same 60 bytes | Result |
| --- | --- |
| Every possible single split | All 59 pass |
| One byte per read | Pass |
| Three reads of 23, 23 and 14 bytes | **The second message disappears** |

[![The three reads produce two events while the original input produces three](assets/preview.png)](https://jayjay9191.github.io/chunkglass/?case=repeat)

[Start with just the stream](https://jayjay9191.github.io/chunkglass/?case=repeat&mode=sweep) and choose **Find failing cuts**. The browser finds 23 and 46 without a recording. Switch to the buffered parser to replay those cuts, or export the three chunks as a JSON replay.

Pair search is available after a single-cut sweep on 3–1,024 bytes. It stops at the first mismatch. Cancel at any time. If you started with a recording, **Restore recording** returns to its original boundaries.

Run these commands in the repository root with Node.js 20 or later. No dependencies are required.

```sh
node cli.mjs --replay examples/repeated.json
node cli.mjs --replay examples/repeated.json --adapter examples/parser.mjs --json
```

The first command reproduces the missing event (exit 1). The second checks the [example parser](examples/parser.mjs) against its own whole-input output and passes (exit 0). Each parser decides whether to emit the final `[DONE]` marker.

## Discover a three-read failure

If the single cuts pass but a stream still loses data, try all ways to split a small fixture into three nonempty chunks. You don't need to know the offsets in advance.

```sh
node cli.mjs examples/dedupe.mjs examples/repeated.sse
node cli.mjs --pairs examples/dedupe.mjs examples/repeated.sse
node cli.mjs --cuts 23,46 examples/dedupe.mjs examples/repeated.sse
node cli.mjs --pairs examples/parser.mjs examples/repeated.sse
```

The deliberately faulty adapter passes the first command. Pair search finds the missing second event on attempt 1,068 of 1,711 and prints `--cuts 23,46`. The next command replays exactly that delivery. Both failures exit with code 1. The example parser passes all 1,711 pairs.

For Node.js, use `check(input, parse, { pairs: true })`. The report gives `pairs.tried` and `pairs.total`. A failing pair appears as two byte offsets in `failures[0].cut`. If the whole input already disagrees with an explicit `expected`, the report flags `whole` before trying any pairs.

This separate mode accepts 3–1,024 bytes and stops at the first difference. A passing run takes `(n-1)(n-2)/2` parser calls after the baseline, up to 522,753. Use a small, offline fixture and a fresh parser each time. A pass covers three reads only. Use the default sweep for two reads and `--replay` for a recorded delivery.

## Reduce seven reads to two

[Open the recorded chat](https://jayjay9191.github.io/chunkglass/?case=recorded) and choose **Reduce chunks**. The parser still emits Hello twice when the only break is after byte 22. **Export reduced replay** saves those two chunks. **Restore recording** brings back all seven. Both files contain the full response, so use redacted or synthetic data.

```sh
node cli.mjs --replay examples/recorded.json --minimize
node cli.mjs --demo --cuts 22
```

Both commands reproduce the extra event at position 2 and exit with code 1. Add `--adapter trusted.mjs` to the first command to try your own deterministic parser with fresh state on every call. For a local fixture use `--minimize --cuts 8,22,23,24,44,45` with the adapter and fixture paths.

The reducer removes only chunk boundaries. It replays the original bytes and keeps a change only if the **entire sequence of output strings** still matches the failing run. It rechecks the baseline and both deliveries before reporting a result. Equal outputs can still have different causes.

In Node, call `check(input, parse, { cuts, minimize: true })`. The original report stays intact. With this option, a reproducible output difference adds `minimized` with `cuts`, `trials` and `complete` to the report and CLI JSON. A failed confirmation returns `minimized: null`. Passing runs, exceptions and invalid adapter outputs have no reduction. The search uses up to 96 additional parser calls, fewer for very large recordings. When `complete` is true, no single remaining boundary can be removed on its own. A different combination could be smaller.

## Record a response

Pass a finite, unread Fetch response body to `capture`. This example uses synthetic data and makes no network requests. Run it as an ES module in the repository root.

```js
import { capture, check } from './chunkglass.mjs';
import parse from './examples/parser.mjs';

const body = new ReadableStream({
  start(controller) {
    const message = 'data: {"text":"same"}\n\n';
    for (const chunk of [message, message, 'data: [DONE]\n\n']) {
      controller.enqueue(new TextEncoder().encode(chunk));
    }
    controller.close();
  }
});
const response = new Response(body);
const replay = await capture(response.body, { model: 'dedupe' });
console.log(replay.cuts); // [23, 46]
const report = await check(replay.stream, parse, { cuts: replay.cuts });
console.log(report.failures); // []
```

**A recording includes the entire response.** Use synthetic or redacted input. To keep a private local file, save `JSON.stringify(replay)` as UTF-8 JSON. Open it in the lab or pass it to `--replay`. Only an explicit `--adapter` argument loads a local module.

- `capture` consumes an unlocked Web stream of nonempty `Uint8Array` reads. Use a finite UTF-8 sample of 2–65,536 bytes. An over-limit or invalid chunk cancels the reader. Use a timeout on the source for long-lived connections.
- Recorded boundaries are the reads visible to the consumer. Buffering and decompression can change them. Timing, HTTP headers and the original network framing are outside the recording.
- The default model is `buffered`. Version 2 stores cumulative byte offsets in `cuts`. An empty array means one read. Version 1 files with a single `cut` still work.
- [Try seven reads](https://jayjay9191.github.io/chunkglass/?case=recorded) in the browser. Run `node cli.mjs --demo --cuts 8,22,23,24,44,45` to replay a seven-chunk delivery. Offsets must increase strictly and fall inside the input. Use one of `--cuts`, `--cut` and `--limit`.

## Explore individual byte boundaries

[Early JSON emission](https://jayjay9191.github.io/chunkglass/) · [Split a UTF-8 character](https://jayjay9191.github.io/chunkglass/?case=utf8) · [Lose a line](https://jayjay9191.github.io/chunkglass/?case=multi) · [Double-count usage](https://jayjay9191.github.io/chunkglass/?case=usage)

Imagine a Server-Sent Events (SSE) client that receives `data: {"text":"Hello"}` in one read and the blank line in the next. The JSON is already valid after byte 22. If the client emits it immediately and keeps the unfinished frame, it emits “Hello” again when the blank line arrives.

```sh
node cli.mjs --demo --cut 22
```

```text
FAIL  62 bytes, 3 events, 1/61 single cuts
  --cut 22  extra
```

Exit code `1` is intentional. The demo counts all three SSE data payloads, including `[DONE]`. Drop `--cut 22` to find the other failing boundaries.

To see the same failure in the browser, select **Chat tokens** and **Early JSON emission**. Run **Test byte boundaries**, move the cut to 22, and compare the two event lists. Switch to **Buffered reference** to see the duplicate disappear. You can also paste SSE text and export a replay.

Two more parser models decode UTF-8 independently per chunk or discard partial frames. The browser compares SSE `data` fields. The reference dispatches on blank lines and ignores fields such as `id` and `retry`.

**Share a reproducer.** Open a UTF-8 SSE fixture (up to 64 KiB), move to the failing cut and select **Export replay**. On another device, choose **Open file** and select the exported JSON. Chunkglass restores the model and byte offset, then recomputes both outputs. It ignores any saved results when replaying.

The browser processes input locally. **Replay files include the entire stream including event text.** Redact secrets before testing. Use a file when exact line endings matter, as the clipboard can change them.

**Go to an exact byte.** If the terminal reports `--cut 46  extra  first difference at event 3`, open the same fixture, choose the matching parser model and enter `46` in **Byte**. Press Enter to split after byte 46. The first two events agree. Row 3 is the first place where the outputs differ. Event numbers start at 1. If the event count matches but a payload changed, both lists scroll to the first differing character. The JSON summary stays unchanged.

Large inputs use a deterministic sample of cuts in the browser. You can test a byte outside the sample. The browser keeps the selected cut when you rerun, change parser models or export a single-cut replay. Editing the stream resets added cuts. The lists show up to 60 events near the first difference. Use the CLI for a larger sweep or your own adapter.

## Run a browser failure in CI

Export a replay from the browser and use it with Node.js. Try the checked-in [byte 22 replay](examples/byte-22.json) first.

```sh
node cli.mjs --replay examples/byte-22.json
node cli.mjs --replay examples/byte-22.json --adapter examples/parser.mjs --json
```

For this single cut, the first command reproduces the extra event with the browser model (exit 1). The second one feeds identical bytes to the [example parser](examples/parser.mjs) and passes (exit 0). It compares that parser's two-packet result with **its own** whole-input result. It checks just this cut. Use a fixture for a full sweep.

Replace the example JSON with your export (up to 2 MiB). Saved outputs are ignored. Only an explicit `--adapter` on the command line can load a local module. Keep your inputs private and use only trusted adapters. The CLI's `--json` output is a summary without the stream. It cannot be used as a browser replay.

For an offline lab, download `chunkglass.html` from [Releases](https://github.com/jayjay9191/chunkglass/releases), or run `npm run offline` and open `dist/chunkglass.html`. No server, package install or API key is needed.

## Try a third-party parser

This optional [eventsource-parser](https://github.com/rexxars/eventsource-parser) example needs Node.js 22.12 or later. Run it from the repository root. Only the example installs a dependency.

```sh
npm ci --ignore-scripts --prefix integrations/eventsource-parser
npm run check --prefix integrations/eventsource-parser
node cli.mjs --replay examples/repeated.json --adapter integrations/eventsource-parser/adapter.mjs
```

The [adapter](integrations/eventsource-parser/adapter.mjs) preserves both messages and the final marker when the stream arrives in three reads. Replace the JSON path with your own export. It compares each SSE data payload, including duplicates and `[DONE]`. The separate check verifies the actual messages across 130 byte boundaries in a multilingual CRLF stream.

Keep the same UTF-8 decoder across reads. Decoding each chunk independently can corrupt a character before the parser even sees it.

## Replay a chat stream with the OpenAI Node SDK

A [synthetic recording](integrations/openai-node/chat.json) delivers the same `哈🐋` delta twice. Both belong in the reply. Chunkglass’s deliberately faulty demo drops the second one. The [SDK adapter](integrations/openai-node/adapter.mjs) keeps both and the usage event with `choices: []`.

From the repository root on Node.js 22+, install the isolated example once. The checks then run offline using the [official SDK](https://github.com/openai/openai-node)’s SSE decoder and an in-memory `Response`. No API key or model request is involved.

```sh
npm ci --ignore-scripts --prefix integrations/openai-node
npm run check --prefix integrations/openai-node
node cli.mjs --replay integrations/openai-node/chat.json --adapter integrations/openai-node/adapter.mjs
```

The check verifies five JSON events at every single byte split and one byte at a time, with LF and CRLF endings. The last command tests just the recorded reads. The SDK consumes `[DONE]`. Omit `--adapter` and its path to reproduce the demo’s missing third event (exit 1).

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
- `--limit N` changes the single-cut budget. `--cut N` or `--cut bytewise` runs only the requested trial against the baseline. Use one cut option at a time.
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
