/** @jest-environment node */
import { MockLanguageModelV4 } from 'ai/test';
import { POST } from '../route';
import { createCodexChatModel } from '@/features/admin-ai/server/codex-model';
import { getAdminAiClient, getChatProfiles, getChatSettings } from '@/features/admin-ai/server/settings';
import { getChatThread, saveChatTurn } from '@/features/admin-ai/server/threads';

const mockResponses = jest.fn();
jest.mock('@ai-sdk/openai', () => ({
  createOpenAI: () => ({ responses: mockResponses }),
}));
jest.mock('server-only', () => ({}));
jest.mock('@/features/admin-ai/server/codex-model', () => ({
  createCodexChatModel: jest.fn(),
}));
jest.mock('@/features/admin-ai/server/settings', () => ({
  ...jest.requireActual('@/features/admin-ai/server/settings'),
  getAdminAiClient: jest.fn(),
  getChatProfiles: jest.fn(),
  getChatSettings: jest.fn(),
}));
jest.mock('@/features/admin-ai/server/threads', () => ({
  ...jest.requireActual('@/features/admin-ai/server/threads'),
  getChatThread: jest.fn(),
  saveChatTurn: jest.fn(),
}));

jest.mock('@/features/admin-ai/server/write-proposals', () => ({
  getAgentWriteContext: jest.fn().mockResolvedValue([]),
  getEnabledAgentWrites: jest.fn().mockResolvedValue(new Set()),
}));

const threadId = 'd81484c0-1e47-4d5a-8ebc-613ec776626d';
const profileId = 'ae15634f-6bc4-48ac-8c72-4a5f7859f4d9';
const message = {
  id: 'staff-message',
  role: 'user',
  parts: [{ type: 'text', text: 'What reporting data is available?' }],
} as const;

function turnRequest(modelProfileId?: string, reasoningEffort?: 'low' | 'medium' | 'high') {
  return new Request('http://localhost/api/admin-ai/chat', {
    method: 'POST',
    body: JSON.stringify({ threadId, message, modelProfileId, reasoningEffort }),
  });
}

const usage = {
  inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

it('rejects callers before resolving models or attempting a tool call', async () => {
  jest.mocked(getAdminAiClient).mockResolvedValue(null);
  expect((await POST(turnRequest())).status).toBe(403);
  expect(getChatProfiles).not.toHaveBeenCalled();
  expect(mockResponses).not.toHaveBeenCalled();
});

it.each([['openai', 1], ['codex', 1], ['codex', 8]] as const)('uses %s to stream %d Admin MCP steps and save the answer', async (kind, discoverySteps) => {
  const codex = kind === 'codex';
  jest.replaceProperty(process, 'env', {
    ...process.env,
    ADMIN_AI_OPENAI_API_KEY: codex ? undefined : 'synthetic-test-key',
    NODE_ENV: codex ? 'development' : 'test',
    ALTITUTOR_WORKTREE_DEV_MANIFEST: codex ? 'synthetic-manifest' : undefined,
    UCAT_CODEX_OAUTH_ENCRYPTION_KEY: codex ? 'synthetic-encryption-key' : undefined,
  });
  const rpc = jest.fn().mockResolvedValue({ data: true, error: null });
  jest.mocked(getAdminAiClient).mockResolvedValue({ rpc } as unknown as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>);
  jest.mocked(getChatSettings).mockResolvedValue({
    model_profile_id: profileId,
    reasoning_effort: null,
    system_prompt: 'Use the reporting catalog.',
  });
  jest.mocked(getChatProfiles).mockResolvedValue([{
    id: profileId, name: 'Codex', model: 'gpt-6.1-terra', temperature: 0.4, max_completion_tokens: 1024,
    provider: {
      id: 'synthetic-provider',
      name: codex ? 'ChatGPT' : 'OpenAI',
      base_url: codex ? 'https://chatgpt.com/backend-api/codex' : 'https://api.openai.com/v1',
      secret_env_var_name: codex ? 'UCAT_CODEX_OAUTH_ENCRYPTION_KEY' : 'OPENAI_API_KEY',
      provider_kind: codex ? 'codex_oauth' : 'chat_completions',
      is_enabled: true,
    },
  }]);
  jest.mocked(getChatThread).mockResolvedValue(null);
  const model = new MockLanguageModelV4({
    doStream: [
      ...Array.from({ length: discoverySteps }, (_, index) => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({
              type: 'tool-call', toolName: 'discover_admin_data', toolCallId: `catalog-${index}`,
              input: '{"search":"enquiries"}',
            });
            controller.enqueue({ type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: undefined } });
            controller.close();
          },
        }),
      })),
      {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'reasoning-start', id: 'reasoning' });
            controller.enqueue({ type: 'reasoning-delta', id: 'reasoning', delta: 'Internal reasoning fixture.' });
            controller.enqueue({ type: 'reasoning-end', id: 'reasoning' });
            controller.enqueue({ type: 'text-start', id: 'text' });
            controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Enquiry data is available.' });
            controller.enqueue({ type: 'text-end', id: 'text' });
            controller.enqueue({ type: 'finish', usage, finishReason: { unified: 'stop', raw: undefined } });
            controller.close();
          },
        }),
      },
    ],
  });
  mockResponses.mockReturnValue(model);
  jest.mocked(createCodexChatModel).mockResolvedValue(
    model as unknown as NonNullable<Awaited<ReturnType<typeof createCodexChatModel>>>,
  );

  const response = await POST(turnRequest(undefined, 'low'));
  expect(response.status).toBe(200);
  const stream = await response.text();
  expect(stream).toContain('tool-output-available');
  expect(stream).toContain('Enquiry data is available.');
  expect(stream).toContain('"phase":"thinking"');
  expect(stream).not.toContain('Internal reasoning fixture.');
  expect(rpc).toHaveBeenCalledWith('is_adminstaff_active');
  if (codex) {
    expect(createCodexChatModel).toHaveBeenCalledWith(
      'synthetic-provider', 'gpt-6.1-terra', expect.stringContaining('Use the reporting catalog.'),
    );
    expect(mockResponses).not.toHaveBeenCalled();
  } else {
    expect(mockResponses).toHaveBeenCalledWith('gpt-6.1-terra');
    expect(createCodexChatModel).not.toHaveBeenCalled();
  }
  expect(model.doStreamCalls).toHaveLength(discoverySteps + 1);
  if (codex) expect(createCodexChatModel).toHaveBeenCalledWith(
    expect.any(String), expect.any(String), expect.stringContaining('Help the signed-in admin staff member'),
  );
  if (discoverySteps === 8) expect(model.doStreamCalls.at(-1)?.tools ?? []).toEqual([]);
  expect(model.doStreamCalls[0].providerOptions?.openai?.reasoningEffort).toBe('low');
  expect(model.doStreamCalls[0].tools?.map((tool) => tool.name)).not.toContain('change_admin_issue');
  expect(saveChatTurn).toHaveBeenCalledWith(expect.anything(), threadId, [
    message,
    expect.objectContaining({ parts: [{ type: 'text', text: 'Enquiry data is available.' }] }),
  ], null, profileId, 'low');
});

it('rejects changing the model of an existing chat before starting inference', async () => {
  const client = { rpc: jest.fn() } as unknown as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
  jest.mocked(getAdminAiClient).mockResolvedValue(client);
  jest.mocked(getChatSettings).mockResolvedValue({ model_profile_id: profileId, reasoning_effort: null, system_prompt: 'Answer directly.' });
  jest.mocked(getChatProfiles).mockResolvedValue([]);
  jest.mocked(getChatThread).mockResolvedValue({
    id: threadId, title: 'Existing chat', messages: [], updated_at: '2026-11-28T00:00:00Z',
    archived_at: null, model_profile_id: profileId, reasoning_effort: null,
  });
  const response = await POST(turnRequest('cd6c61ff-10b5-4f54-acfd-b039bab1687d'));
  expect(response.status).toBe(409);
  expect(await response.text()).toBe('Start a new chat to use a different model.');
  expect(mockResponses).not.toHaveBeenCalled();
  expect(createCodexChatModel).not.toHaveBeenCalled();
});

it('locks reasoning effort to the new chat selection', async () => {
  const client = { rpc: jest.fn() } as unknown as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
  jest.mocked(getAdminAiClient).mockResolvedValue(client);
  jest.mocked(getChatSettings).mockResolvedValue({ model_profile_id: profileId, reasoning_effort: null, system_prompt: 'Answer directly.' });
  jest.mocked(getChatProfiles).mockResolvedValue([]);
  jest.mocked(getChatThread).mockResolvedValue({
    id: threadId, title: 'Existing chat', messages: [], updated_at: '2026-11-28T00:00:00Z',
    archived_at: null, model_profile_id: profileId, reasoning_effort: 'low',
  });
  const response = await POST(turnRequest(undefined, 'high'));
  expect(response.status).toBe(409);
  expect(mockResponses).not.toHaveBeenCalled();
  expect(createCodexChatModel).not.toHaveBeenCalled();
});
