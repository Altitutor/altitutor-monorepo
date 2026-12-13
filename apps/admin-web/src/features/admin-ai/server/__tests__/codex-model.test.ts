/** @jest-environment node */
import { createOpenAI } from '@ai-sdk/openai';
import { isStepCount, Output, streamText, tool, ToolLoopAgent } from 'ai';
import { z } from 'zod';
import { codexResponsesFetch } from '../codex-model';
import { interpretationSchema } from '@/features/quick-replies/suggestions';

jest.mock('server-only', () => ({}));

function events(...items: Record<string, unknown>[]) {
  return new Response(items.map((item) => `data: ${JSON.stringify(item)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

afterEach(() => jest.restoreAllMocks());

it('streams a Codex tool call and sends its result back through stateless Responses', async () => {
  const call = { type: 'function_call', id: 'fc_item', call_id: 'call_catalog', name: 'catalog' };
  const message = { type: 'message', id: 'msg_answer' };
  const completed = { type: 'response.completed', response: {} };
  const fetch = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(events(
      { type: 'response.output_item.added', output_index: 0, item: { ...call, arguments: '' } },
      { type: 'response.output_item.done', output_index: 0, item: { ...call, arguments: '{}', status: 'completed' } },
      completed,
    ))
    .mockResolvedValueOnce(events(
      { type: 'response.output_item.added', output_index: 0, item: message },
      { type: 'response.output_text.delta', output_index: 0, item_id: message.id, delta: 'Enquiry data is available.' },
      { type: 'response.output_item.done', output_index: 0, item: message },
      completed,
    ));

  const execute = jest.fn(async () => ({ dataset: 'enquiries' }));
  const instructions = 'Use the reporting catalog.';
  const agent = new ToolLoopAgent({
    model: createOpenAI({ apiKey: 'synthetic', fetch: codexResponsesFetch(instructions) }).responses('gpt-5.3-codex'),
    providerOptions: { openai: { store: false, strictJsonSchema: false } },
    tools: { catalog: tool({ inputSchema: z.object({}), execute }) },
    stopWhen: isStepCount(2),
  });

  const abortSignal = new AbortController().signal;
  const result = await agent.stream({ prompt: 'What data is available?', abortSignal });
  const deltas: string[] = [];
  for await (const delta of result.textStream) deltas.push(delta);
  expect(deltas).toEqual(['Enquiry data is available.']);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);

  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe('https://chatgpt.com/backend-api/codex/responses');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeDefined();
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ instructions, stream: true, store: false, include: ['reasoning.encrypted_content'] });
    expect(body).not.toHaveProperty('max_output_tokens');
    expect(body.input).not.toContainEqual(expect.objectContaining({ role: 'developer' }));
  }
  const continuation = JSON.parse(String(fetch.mock.calls[1][1]?.body));
  expect(continuation.input).toEqual(expect.arrayContaining([
    { type: 'function_call', call_id: 'call_catalog', name: 'catalog', arguments: '{}' },
    expect.objectContaining({ type: 'function_call_output', call_id: 'call_catalog' }),
  ]));
});

it('passes Luna Max through the ChatGPT Responses connector', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(events(
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_answer' } },
    { type: 'response.output_text.delta', output_index: 0, item_id: 'msg_answer', delta: 'Ready' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg_answer' } },
    { type: 'response.completed', response: {} },
  ));
  const agent = new ToolLoopAgent({
    model: createOpenAI({ apiKey: 'synthetic', fetch: codexResponsesFetch('Assist staff.') }).responses('gpt-6-luna'),
    providerOptions: { openai: { reasoningEffort: 'max' } },
  });
  const response = await agent.stream({ prompt: 'Reply Ready.' });
  const answer: string[] = [];
  for await (const delta of response.textStream) answer.push(delta);
  expect(answer.join('')).toBe('Ready');
  const body: unknown = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
  expect(body).toMatchObject({ model: 'gpt-6-luna', reasoning: { effort: 'max' } });
});

it('reads structured quick replies through the stateless ChatGPT stream', async () => {
  const output = { reply: 'Which subject?', action: null, followThrough: [] };
  const message = { type: 'message', id: 'msg_suggestion' };
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(events(
    { type: 'response.output_item.added', output_index: 0, item: message },
    { type: 'response.output_text.delta', output_index: 0, item_id: message.id, delta: JSON.stringify(output) },
    { type: 'response.output_item.done', output_index: 0, item: message },
    { type: 'response.completed', response: {} },
  ));
  const response = streamText({
    model: createOpenAI({ apiKey: 'synthetic', fetch: codexResponsesFetch('Suggest a reply.') }).responses('gpt-6-luna'),
    prompt: 'Fictional school enquiry',
    output: Output.object({ schema: interpretationSchema }),
  });
  await expect(response.output).resolves.toEqual(output);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
    stream: true, store: false, text: { format: { type: 'json_schema' } },
  });
});
