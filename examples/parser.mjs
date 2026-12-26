// This fixture carries JSON text deltas plus a [DONE] marker.
import { dataFrames } from '../chunkglass.mjs';

export default function parse(chunks) {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let text = '';
  for (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
  text += decoder.decode();
  const tokens = [];
  for (const data of dataFrames(text)) {
    if (data === '[DONE]') break;
    tokens.push(JSON.parse(data).text);
  }
  return tokens;
}
