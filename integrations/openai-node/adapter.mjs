import { Stream } from 'openai/core/streaming';

// Each trial gets a fresh response. Pass the bytes through without decoding,
// concatenating or splitting them again before the SDK sees them.
export default async function parse(chunks) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const response = new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const events = [];
  for await (const event of Stream.fromSSEResponse(response, new AbortController())) {
    // Keep the full payload, including empty choices, finish reasons and usage.
    events.push(JSON.stringify(event));
  }
  return events;
}
