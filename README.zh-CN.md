# Chunkglass

记录解析器每次读到的 SSE 数据，在浏览器和命令行中按相同的字节顺序与分块方式重放。

[**试试三次读取才会出现的错误**](https://jayjay9191.github.io/chunkglass/?case=repeat&mode=sweep) · [下载离线版](https://github.com/jayjay9191/chunkglass/releases/latest) · [English](README.md)

[为什么 6 个 token 会被记成 18 个？](https://jayjay9191.github.io/chunkglass/case/zh.html) 切换读取方式，查看已经合并的修复在全部 173 个单切点上的结果。

## 每个切点都通过，为什么还会漏消息？

连续两条消息的内容都是 `same`，两条都应该保留。演示里的解析器有个刻意保留的错误。连续两块内容相同且都以两个换行符结尾时，它会把后一块误判为重传，直接丢掉。

| 同样 60 字节的不同读取方式 | 结果 |
| --- | --- |
| 试遍每个单切点 | 59 次全部通过 |
| 每次读取 1 字节 | 通过 |
| 分 3 次读取 23、23、14 字节 | **第二条消息消失** |

[![一次读取有三条事件，按实际分块重放只剩两条](assets/preview-cn.png)](https://jayjay9191.github.io/chunkglass/?case=repeat)

[从原始字节开始](https://jayjay9191.github.io/chunkglass/?case=repeat&mode=sweep)，点击「搜索异常切点」。无需提供录制文件，浏览器会自动找到 23 和 46。切换到完整缓冲可按相同切点对比，也可以导出三段读取的 JSON 复现文件。

单切点扫描后，3～1,024 字节的样本可继续搜索双切点。找到第一组异常即停止，也可随时取消。如果之前导入过录制文件，点击「还原录制」可找回原来的分块。

在仓库根目录用 Node.js 20 或更高版本运行以下命令，无需安装依赖。

```sh
node cli.mjs --replay examples/repeated.json
node cli.mjs --replay examples/repeated.json --adapter examples/parser.mjs --json
```

第一条命令按录制的分块复现丢失，预期退出码为 1。第二条用[示例适配器](examples/parser.mjs)与该适配器一次读完的结果比较，预期退出码为 0。是否把末尾的 `[DONE]` 计入输出由解析器决定。

## 自动找出会丢消息的三次读取方式

所有单切点都通过，流里却仍会漏消息时，可以把短样本拆成三个非空块，逐一检查每一对切点。事先无须知道出错的位置。

```sh
node cli.mjs examples/dedupe.mjs examples/repeated.sse
node cli.mjs --pairs examples/dedupe.mjs examples/repeated.sse
node cli.mjs --cuts 23,46 examples/dedupe.mjs examples/repeated.sse
node cli.mjs --pairs examples/parser.mjs examples/repeated.sse
```

第一条命令通过。第二条会在 1,711 种分法中试到第 1,068 种时发现第 2 条消息丢失，打印 `--cuts 23,46`。第三条直接复现这次错误。这两条命令的预期退出码都是 1。第四条换用正常的解析器，全部 1,711 种分法都通过。

在 Node.js 中调用 `check(input, parse, { pairs: true })`。报告中的 `pairs.tried` 和 `pairs.total` 分别是已试次数与总数。失败时，`failures[0].cut` 给出两个字节偏移。如果整段读取已与指定的 `expected` 不符，报告会标注 `whole`，并跳过切点搜索。

这个独立模式接受 3 到 1,024 字节的样本，遇到第一个差异就停止。全部通过时，除基准外还要调用解析器 `(n-1)(n-2)/2` 次，最多 522,753 次。请使用小型离线样本，每次调用都从新状态开始。通过只代表三次读取的所有分法都一致。两次读取仍用默认检查，录制文件仍用 `--replay`。

## 从七次读取精简到两次

打开[录制分块示例](https://jayjay9191.github.io/chunkglass/?case=recorded)，点击「精简分块」。只保留第 22 字节后的切点，解析器仍然会把 Hello 输出两次。「导出精简复现」保存这两块，「还原录制」可恢复原来的七块。两份文件都包含完整响应，请先脱敏或使用模拟数据。

```sh
node cli.mjs --replay examples/recorded.json --minimize
node cli.mjs --demo --cuts 22
```

两个命令都能复现第 2 条事件重复的问题，退出码为 1。要测试自己的解析器，给第一条命令加上 `--adapter trusted.mjs`。每次调用都要从新状态开始，相同输入应得到相同结果。也可以在本地适配器和样本路径前加上 `--minimize --cuts 8,22,23,24,44,45`。

精简只移除分块边界，所有字节保持原样。只有错误输出的**整组事件逐条完全相同**，才会接受这次精简。最后还会重新验证整段输入、原始录制和精简录制。相同的错误输出仍可能来自不同原因。

Node.js 接口为 `check(input, parse, { cuts, minimize: true })`。原始检查报告保留。启用此选项后，如果输出差异可复现，报告与 CLI JSON 会增加 `minimized` 字段，包含切点 `cuts`、额外调用次数 `trials` 和搜索是否完成 `complete`。复验不一致时返回 `minimized: null`。测试通过、抛错或返回格式错误时不做精简。最多额外调用解析器 96 次，超大录制会提前停止。搜索完成表示单独移除任何剩余切点都会改变输出，其他组合仍有可能更短。

## 录制一次响应

把一次有限、尚未读取的 Fetch 响应体传给 `capture`。下面的示例使用合成数据，不发起网络请求。可以在仓库根目录作为 ES 模块运行。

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

**录制文件含完整响应。** 请使用合成数据或已脱敏的输入。将 `JSON.stringify(replay)` 保存为本地 UTF-8 JSON 文件后，可在网页打开或交给 `--replay`。只有命令行明确指定 `--adapter` 才会加载本地模块。

- `capture` 会读完未锁定的 Web 流，每块必须是非空的 `Uint8Array`。使用 2 至 65,536 字节的有限 UTF-8 样本。收到超限或无效块时会取消读取。长连接需在源端设定超时。
- 记录的是消费方实际读到的分块。缓冲和解压都可能改变分块方式。文件不保存到达时间、HTTP 头或网络传输帧。
- 默认模型为 `buffered`。第 2 版文件用 `cuts` 保存每次切分时累计读到的字节数。空数组代表一次读完。第 1 版的单切点文件仍能使用。
- 已知切点时，可直接运行 `node cli.mjs --demo --cuts 8,22,23,24,44,45` [重放七次读取](https://jayjay9191.github.io/chunkglass/?case=recorded)。切点必须严格递增且位于输入内部。`--cuts`、`--cut`、`--limit` 三种选项只能选一种。

## 逐个排查字节切点

[提前输出 JSON](https://jayjay9191.github.io/chunkglass/) · [拆开一个汉字](https://jayjay9191.github.io/chunkglass/?case=utf8) · [丢失半条消息](https://jayjay9191.github.io/chunkglass/?case=multi) · [重复统计用量](https://jayjay9191.github.io/chunkglass/?case=usage)

假设服务端推送事件（SSE）客户端先收到 `data: {"text":"Hello"}`，下一次读取才收到分隔事件的空行。读完第 22 个字节，JSON 已经完整。如果客户端立即输出内容，又把这段尚未结束的事件留在缓冲区，空行到达时就会再输出一次“Hello”。

```sh
node cli.mjs --demo --cut 22
```

```text
FAIL  62 bytes, 3 events, 1/61 single cuts
  --cut 22  extra
```

这条命令预期返回退出码 `1`。演示把三条 SSE 数据都计入事件数，其中包括 `[DONE]`。去掉 `--cut 22` 即可查找其他会触发问题的切分位置。

在浏览器中选择「对话片段」和「提前输出 JSON」。点击「测试字节切分」，把切分位置移到 22，对照两列事件。选择「改用完整缓冲」后，重复事件就会消失。

另外两个解析器分别演示每块独立解码 UTF-8 和丢弃不完整事件。浏览器只比较 SSE `data` 字段。参考实现遇到空行才输出事件，忽略 `id`、`retry` 等字段。

**分享复现步骤。** 打开不超过 64 KiB 的 UTF-8 样本，找到异常切点后点击「导出复现数据」。在另一台设备上用「打开文件」选择导出的 JSON，即可恢复解析方式和字节切点。工具会重新计算两列结果，文件中保存的结果不会影响计算。

浏览器在本机处理输入。**复现文件包含完整输入，请先脱敏。** 如果要保留精确的换行符，请打开原始文件，剪贴板可能会改变换行符。

**跳到指定字节。** 如果终端显示 `--cut 46  extra  first difference at event 3`，打开相同的样本，选择相应的解析模型，在「字节」框内填入 `46` 并按回车。此时在第 46 个字节后切开，前两条事件一致，第 3 条首次出现差异。事件从 1 开始编号，JSON 摘要格式保持不变。如果事件数量相同、内容不同，两列会滚动到首个不同的字符并标出位置。

对于较大的样本，浏览器按固定规则抽取部分切点。也可输入抽样范围之外的切点。重新测试、切换解析器或导出单切点复现文件时都会保留当前选择。编辑原文后会清除额外切点。每列最多显示第一处差异附近的 60 条事件。要检查更多切点或接入自己的解析器，请使用命令行。

## 用命令行复测网页发现的问题

网页导出的 JSON 可直接交给 Node.js。先用仓库自带的[第 22 字节样本](examples/byte-22.json)试一次。

```sh
node cli.mjs --replay examples/byte-22.json
node cli.mjs --replay examples/byte-22.json --adapter examples/parser.mjs --json
```

第一条命令用网页中的解析模型复现多输出一条事件的故障，预期退出码为 1。第二条命令在完全相同的输入和切点上运行[示例解析器](examples/parser.mjs)，预期退出码为 0。对照基准是该解析器一次读完整段时的输出。这里仅复测一个切点，完整扫描仍使用原始文件。

把示例文件换成网页导出的 JSON，大小上限为 2 MiB。复测时重新解析数据，忽略文件里保存的输出。只有命令行明确指定的 `--adapter` 才会加载本地模块，请只使用可信文件。网页复现文件含原文，CLI 的 `--json` 是不含原文的摘要，不能用来回导网页。

要在断网环境中测试，可从[发行页](https://github.com/jayjay9191/chunkglass/releases)下载 `chunkglass.html`，或在本地运行 `npm run offline`，双击打开 `dist/chunkglass.html`。不需要服务器、第三方依赖或 API 密钥。

## 试用第三方解析器

仓库提供了 [eventsource-parser](https://github.com/rexxars/eventsource-parser) 的可选示例。需要 Node.js 22.12 或更高版本。在仓库根目录运行以下命令，依赖只安装到示例目录。

```sh
npm ci --ignore-scripts --prefix integrations/eventsource-parser
npm run check --prefix integrations/eventsource-parser
node cli.mjs --replay examples/repeated.json --adapter integrations/eventsource-parser/adapter.mjs
```

[适配器](integrations/eventsource-parser/adapter.mjs) 能保留两条重复消息和末尾的 `[DONE]`。将 JSON 路径换成自己导出的文件，就能逐条比对 SSE 数据。独立检查还会在一段采用 CRLF 换行的多语言样本上，验证全部 130 个切点是否都输出预期内容。

要在多次读取间使用同一个 UTF-8 解码器，并保留解码状态。若每块独立解码，一个汉字被切开时，文本在送到解析器之前就可能已经损坏。

## 用 OpenAI Node SDK 重放聊天流

这份[合成录制](integrations/openai-node/chat.json)连续收到两条 `哈🐋`，两条都应该显示。Chunkglass 故意写错的演示解析器会丢掉第二条。[SDK 适配器](integrations/openai-node/adapter.mjs)保留了两条消息，也保留了 `choices: []` 的用量事件。

在仓库根目录用 Node.js 22 或更高版本运行。第一条命令只给这个示例安装依赖，之后可离线使用。[官方 SDK](https://github.com/openai/openai-node) 的 SSE 解码器直接读取内存中的 `Response`，无需 API 密钥，也不会请求模型。

```sh
npm ci --ignore-scripts --prefix integrations/openai-node
npm run check --prefix integrations/openai-node
node cli.mjs --replay integrations/openai-node/chat.json --adapter integrations/openai-node/adapter.mjs
```

第二条命令分别用 LF 和 CRLF 换行，逐一验证每个字节切点和逐字节输入都能得到预期的 5 个 JSON 事件。最后一条只验证录制的分块。SDK 会消费 `[DONE]`。去掉 `--adapter` 及其路径，就能复现演示解析器丢失第 3 个事件的问题（退出码 1）。

## 检查自己的解析器

```sh
node cli.mjs examples/parser.mjs examples/fixture.sse
node cli.mjs examples/parser.mjs examples/fixture.sse --limit 3 --json
node cli.mjs examples/parser.mjs examples/fixture.sse --cut bytewise
```

[示例适配器](examples/parser.mjs) 会输出两个相同的鲸鱼表情，遇到 `[DONE]` 时停止。无论怎样分块，这两条合法事件都应该保留。

将本地模块的解析函数设为默认导出，或命名导出为 `parse`。每次调用接收 `Uint8Array[]`，返回 `string[]` 或 `Promise<string[]>`。每轮都要创建新的解析器状态，按顺序送入各块，再返回有序的事件列表。对于结构化事件，可以选择需要比较的字段，按固定顺序序列化为字符串。要重放失败用例，请保持输入文件的字节不变，传入报告中的 `--cut` 值。

**只运行可信的适配器。** Node 会以你的权限执行代码，包括访问文件和网络。CLI 的 JSON 报告列出计数、切分位置和失败类型，不包含输入原文和输出事件。

## 通过检查意味着什么

- CLI 用解析器一次读完整个文件时的输出作为基准。输出必须是非空字符串数组。输入文件大小为 **2 至 65,536 字节**。
- 单次切分指在第 `N` 个字节后将输入分成两块。长度为 `L` 字节的文件共有 `L − 1` 个切分位置。默认上限为 2,048 个，未超过上限时全部测试，超过时按固定规则采样。此外，工具会单独测试每次只送入一个字节的情况。
- `--limit N` 调整单切点数量上限。使用 `--cut N` 或 `--cut bytewise` 时，只把指定的一种分块方式与基准对比。`--limit` 和 `--cut` 不能同时使用。
- 退出码 `0` 表示结果一致，`1` 表示发现差异，`2` 表示无法完成检查。JSON 中的 `exhaustiveSingleCuts` 仅表示是否测过全部单切点，即使为真也未穷举所有多块组合。

解析器可能每次都输出相同的错误结果。如果知道正确的事件序列，可以把它传给 `check`，连同一次读完整个输入的结果一起验证。以下代码可在仓库根目录作为 ES 模块运行。

```js
import { readFile } from 'node:fs/promises';
import { check } from './chunkglass.mjs';
import parse from './examples/parser.mjs';

const input = await readFile('examples/fixture.sse');
const report = await check(input, parse, { expected: ['🐋', '🐋'] });
console.log(report.failures); // []
```

## 一个真实的 SSE 回归案例

[whale_girl #310](https://github.com/Banan1cee/whale_girl/pull/310) 修复了客户端提前消费不完整事件的问题。离线验证使用修复前后的客户端代码，输入为 174 字节的合成数据流，包含两条相同的 `鲸🐋` 文本增量，每条记录 3 个 token 的用量，以 LF 空行分隔，最后是 `[DONE]`。适配器同时记录文本和用量。

| 客户端 | 173 个单切点中失败的位置 | 逐字节输入的文本片段数 | 逐字节输入的累计用量 |
| --- | --- | ---: | ---: |
| [修复前](https://github.com/Banan1cee/whale_girl/blob/5a5e9fb0265613e670b5641d0bc0a6e71a16d7ed/src/llm/client.js) | 78、79、158、159 | 6 | 18 |
| [修复后](https://github.com/Banan1cee/whale_girl/blob/493de2eddf2d9c91baa46be463cea3eff92af9e9/src/llm/client.js) | 无 | 2 | 6 |

内置演示使用更短的合成样本和特意保留缺陷的解析器。上表数据来自对上游客户端代码的独立验证。
