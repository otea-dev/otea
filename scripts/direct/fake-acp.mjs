// Trial only. A stand-in for the ACP adapter for the fake pass: it answers each prompt with a fixed
// line and calls no model.
import { createInterface } from 'node:readline';

const print = (object) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...object })}\n`);

createInterface({ input: process.stdin }).on('line', (raw) => {
  const { id, method, params } = JSON.parse(raw);
  if (method === 'initialize') print({ id, result: { protocolVersion: 1 } });
  else if (method === 'session/new') print({ id, result: { sessionId: `fake-${process.pid}` } });
  else if (method === 'session/prompt') {
    const text = params.prompt[0].text;
    const reply = text.includes('Message ') ? 'CHA-4: landed. The last 150 plays.' : 'ready';
    print({
      method: 'session/update',
      params: {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } },
      },
    });
    print({ id, result: { stopReason: 'end_turn' } });
  }
});
