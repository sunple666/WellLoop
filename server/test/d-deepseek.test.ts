import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeepSeekModel,
  createDeepSeekModelFromEnv,
} from '../src/modules/d/agent/deepseek.ts';

test('DeepSeek adapter is disabled without DEEPSEEK_API_KEY', () => {
  assert.equal(createDeepSeekModelFromEnv({}), null);
  assert.equal(createDeepSeekModelFromEnv({ DEEPSEEK_API_KEY: '   ' }), null);
  assert.ok(createDeepSeekModelFromEnv({ DEEPSEEK_API_KEY: 'test-key' }));
});

test('DeepSeek adapter calls the OpenAI-compatible endpoint and loops over tool calls', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  let call = 0;
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init;
    call += 1;
    const payload =
      call === 1
        ? {
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call-1',
                      type: 'function',
                      function: { name: 'searchApprovedActions', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          }
        : {
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '```json\n{"templates":[{"actionId":"stand_desk_2m"}]}\n```',
                },
              },
            ],
          };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const toolCalls: Array<{ name: string; args: unknown }> = [];
  const model = createDeepSeekModel({
    apiKey: 'test-key',
    baseUrl: 'https://api.example.invalid',
    model: 'deepseek-chat',
    fetchImpl: fakeFetch,
  });
  const result = await model.run({
    task: 'initial_plan',
    input: {} as never,
    tools: [
      {
        name: 'searchApprovedActions',
        description: 'search',
        parameters: { type: 'object', properties: {} },
      },
    ],
    toolbox: {
      call: async (name: string, args: unknown) => {
        toolCalls.push({ name, args });
        return { items: [{ actionId: 'stand_desk_2m' }] };
      },
    } as never,
    signal: new AbortController().signal,
  });

  assert.deepEqual(result, { templates: [{ actionId: 'stand_desk_2m' }] });
  assert.equal(capturedUrl, 'https://api.example.invalid/chat/completions');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer test-key');
  const sent = JSON.parse(String(capturedInit?.body)) as {
    model: string;
    messages: Array<{ role: string }>;
    tools: Array<{ function: { name: string } }>;
  };
  assert.equal(sent.model, 'deepseek-chat');
  assert.equal(sent.tools[0].function.name, 'searchApprovedActions');
  assert.equal(sent.messages[0].role, 'system');
  assert.deepEqual(toolCalls, [{ name: 'searchApprovedActions', args: {} }]);
});
