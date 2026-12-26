import { createParser } from 'eventsource-parser';

// Compare every SSE data payload, including repeated values and [DONE].
export default function parse(chunks) {
  const events = [];
  const parser = createParser({ onEvent: event => events.push(event.data) });
  // Let the parser strip a single leading byte order mark.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  for (const chunk of chunks) parser.feed(decoder.decode(chunk, { stream: true }));
  const tail = decoder.decode();
  if (tail) parser.feed(tail);
  return events;
}
