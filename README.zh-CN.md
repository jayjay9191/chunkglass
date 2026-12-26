# Chunkglass

定位让流式解析器重复输出、漏掉事件或产生乱码的字节切分位置。

[打开交互演示](https://jayjay9191.github.io/chunkglass/) · [离线版下载](https://github.com/jayjay9191/chunkglass/releases) · [English](README.md)

[拆开一个汉字](https://jayjay9191.github.io/chunkglass/?case=utf8) · [丢失半条消息](https://jayjay9191.github.io/chunkglass/?case=multi) · [重复统计用量](https://jayjay9191.github.io/chunkglass/?case=usage)

[![在第 22 字节切分后，提前解析的事件从三条变为四条](assets/preview-cn.png)](https://jayjay9191.github.io/chunkglass/)

假设服务端推送事件（SSE）客户端先收到 `data: {"text":"Hello"}`，下一次读取才收到分隔事件的空行。读完第 22 个字节，JSON 已经完整。如果客户端立即输出内容，又把这段尚未结束的事件留在缓冲区，空行到达时就会再输出一次“Hello”。

## 复现一次重复输出

在 [jayjay9191/chunkglass](https://github.com/jayjay9191/chunkglass) 仓库根目录运行以下命令。需要 Node.js 20 或更高版本，无需安装依赖。

```sh
node cli.mjs --demo --cut 22
```

```text
FAIL  62 bytes, 3 events, 1/61 single cuts
  --cut 22  extra
```

这条命令预期返回退出码 `1`。演示把三条 SSE 数据都计入事件数，其中包括 `[DONE]`。去掉 `--cut 22` 即可查找其他会触发问题的切分位置。

在浏览器中选择「对话片段」和「提前输出 JSON」。点击「测试字节切分」，把切分位置移到 22，对照两列事件。选择「改用完整缓冲」后，重复事件就会消失。

另外两个解析器分别演示每块独立解码 UTF-8 和丢弃不完整事件。浏览器只比较单次切分前后的 SSE `data` 字段。参考实现遇到空行才输出事件，忽略 `id`、`retry` 等字段。

**分享复现步骤。** 打开不超过 64 KiB 的 UTF-8 样本，找到异常切点后点击「导出复现数据」。在另一台设备上用「打开文件」选择导出的 JSON，即可恢复解析方式和字节切点。工具会重新计算两列结果，文件中保存的结果不会影响计算。

浏览器在本机处理输入。**复现文件包含完整的输入和输出，请先脱敏。** 如果要保留精确的换行符，请打开原始文件，剪贴板可能会改变换行符。

对于较大的样本，浏览器按固定规则抽取部分切点。每列最多显示第一处差异附近的 60 条事件，导出时保留全部事件。要检查更多切点或接入自己的解析器，请使用命令行。

## 用命令行复测网页发现的问题

网页导出的 JSON 可直接交给 Node.js。先用仓库自带的[第 22 字节样本](examples/byte-22.json)试一次。

```sh
node cli.mjs --replay examples/byte-22.json
node cli.mjs --replay examples/byte-22.json --adapter examples/parser.mjs --json
```

第一条命令用网页中的解析模型复现多输出一条事件的故障，预期退出码为 1。第二条命令在完全相同的输入和切点上运行[示例解析器](examples/parser.mjs)，预期退出码为 0。对照基准是该解析器一次读完整段时的输出。这里仅复测一个切点，完整扫描仍使用原始文件。

把示例文件换成网页导出的 JSON，大小上限为 2 MiB。复测时重新解析数据，忽略文件里保存的输出。只有命令行明确指定的 `--adapter` 才会加载本地模块，请只使用可信文件。网页复现文件含原文，CLI 的 `--json` 是不含原文的摘要，不能用来回导网页。

要在断网环境中测试，可从[发行页](https://github.com/jayjay9191/chunkglass/releases)下载 `chunkglass.html`，或在本地运行 `npm run offline`，双击打开 `dist/chunkglass.html`。不需要服务器、第三方依赖或 API 密钥。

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
