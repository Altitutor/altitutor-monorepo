import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ChatInit } from 'ai';
import { type AgentChatMessage, composerDocument, readComposer } from '../../chat-content';
import { AdminChat } from '../AdminChat';
import { AgentChatSessions } from '../AgentChatSessions';

const mockChats: MockChat[] = [];
const mockUseChat = jest.fn();
const mockOpenPane = jest.fn();
const mockRouter = { push: jest.fn(), refresh: jest.fn() };

class MockChat {
  id: string;
  messages: AgentChatMessage[];
  sendMessage = jest.fn();
  stop = jest.fn();
  constructor(public options: ChatInit<AgentChatMessage>) {
    this.id = options.id ?? '';
    this.messages = options.messages ?? [];
    mockChats.push(this);
  }
}

jest.mock('@ai-sdk/react', () => ({
  Chat: function (init: ChatInit<AgentChatMessage>) { return new MockChat(init); },
  useChat: (options: { chat: MockChat }) => {
    mockUseChat(options.chat);
    return { messages: options.chat.messages, sendMessage: options.chat.sendMessage, status: 'ready', stop: options.chat.stop };
  },
}));
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('../../server/actions', () => ({ changeAgentChat: jest.fn() }));
jest.mock('ai', () => ({ DefaultChatTransport: jest.fn() }));
jest.mock('../AgentMessage', () => ({ AgentMessage: () => null }));
jest.mock('@/shared/components/pane-workspace/pane-routing', () => ({
  getOtherWorkspacePanes: () => [],
  requestAgentPane: (...args: unknown[]) => mockOpenPane(...args),
}));
jest.mock('../AgentComposer', () => ({
  AgentComposer: ({ document, onSubmit }: { document: unknown; onSubmit: (content: unknown) => void }) => {
    const parsed = composerDocument.safeParse(document);
    return <>
      <textarea aria-label="Message" readOnly value={parsed.success ? readComposer(parsed.data).text : ''} />
      <button type="button" onClick={() => onSubmit({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'How many enquiries?' }] }] })}>
        Send test message
      </button>
    </>;
  },
}));

const first = '1358f77c-e0ca-450c-adf0-ce1888445579';
const second = 'c3dd7030-6cf6-4d11-bac4-df600a295d0b';
const staff: AgentChatMessage = { id: 'staff', role: 'user', parts: [{ type: 'text', text: 'How many enquiries?' }] };
const view = (id: string) => <AgentChatSessions><AdminChat key={id} id={id} initialMessages={[]} threads={[]} /></AgentChatSessions>;

beforeEach(() => {
  window.history.replaceState(null, '', '/agent');
  mockChats.length = 0;
  jest.clearAllMocks();
});

it('keeps a tool-only turn on the draft chat and lets the user retry it', () => {
  render(view(first));
  fireEvent.click(screen.getByRole('button', { name: 'Send test message' }));
  expect(location.search).toBe(`?draft=${first}`);
  const chat = mockChats[0];
  const message: AgentChatMessage = { id: 'assistant', role: 'assistant', parts: [{ type: 'step-start' }] };
  act(() => chat.options.onFinish?.({
    message, messages: [staff, message], isAbort: false, isDisconnect: false, isError: false, finishReason: 'tool-calls',
  }));
  expect(location.search).toBe(`?draft=${first}`);
  expect(chat.messages).toEqual([]);
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('How many enquiries?');
  expect(screen.getByRole('status')).toHaveTextContent('The model returned an empty response.');
});

it('keeps the live chat instance across switches and defers its pane action when it finishes in the background', () => {
  const { rerender } = render(view(first));
  fireEvent.click(screen.getByRole('button', { name: 'Send test message' }));
  expect(screen.getByText('How many enquiries?')).toBeInTheDocument();
  expect(screen.getByLabelText('Generating reply')).toBeInTheDocument();
  const chat = mockChats[0];

  window.history.replaceState(null, '', `/agent?thread=${second}`);
  rerender(view(second));
  expect(chat.stop).not.toHaveBeenCalled();
  window.history.replaceState(null, '', `/agent?draft=${first}`);
  rerender(view(first));
  expect(mockUseChat).toHaveBeenLastCalledWith(chat);
  expect(screen.getByLabelText('Generating reply')).toBeInTheDocument();

  window.history.replaceState(null, '', `/agent?thread=${second}`);
  rerender(view(second));
  const target = { href: '/sessions', title: 'Sessions' };
  const message: AgentChatMessage = {
    id: 'reply', role: 'assistant', parts: [{
      type: 'dynamic-tool', state: 'output-available', toolName: 'open_admin_pane', toolCallId: 'call',
      input: { page: 'sessions' }, output: { pane: target },
    }],
  };
  act(() => chat.options.onFinish?.({
    message, messages: [staff, message], isAbort: false, isDisconnect: false, isError: false, finishReason: 'stop',
  }));
  expect(location.search).toBe(`?thread=${second}`);
  expect(mockOpenPane).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Open Sessions alongside' })).not.toBeInTheDocument();

  window.history.replaceState(null, '', `/agent?thread=${first}`);
  rerender(view(first));
  expect(mockUseChat).toHaveBeenLastCalledWith(chat);
  expect(chat.messages.at(-1)?.parts).toEqual([{ type: 'text', text: 'Requested a pane for Sessions.' }]);
  expect(screen.queryByLabelText('Generating reply')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open Sessions alongside' }));
  expect(mockOpenPane).toHaveBeenCalledWith(target);
});

it('queues a follow-up until the previous turn has completed', async () => {
  render(view(first));
  const send = screen.getByRole('button', { name: 'Send test message' });
  fireEvent.click(send);
  fireEvent.click(send);
  const chat = mockChats[0];
  expect(chat.sendMessage).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('list', { name: 'Queued messages' })).toHaveTextContent('How many enquiries?');

  const message: AgentChatMessage = {
    id: 'answer', role: 'assistant', parts: [{ type: 'text', text: 'One' }],
  };
  await act(async () => chat.options.onFinish?.({
    message, messages: [staff, message], isAbort: false, isDisconnect: false, isError: false, finishReason: 'stop',
  }));

  expect(chat.sendMessage).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('list', { name: 'Queued messages' })).not.toBeInTheDocument();
});

it('keeps the queue in order when another message is added after stopping', () => {
  render(view(first));
  const send = screen.getByRole('button', { name: 'Send test message' });
  fireEvent.click(send);
  fireEvent.click(send);
  const chat = mockChats[0];
  const message: AgentChatMessage = { id: 'stopped', role: 'assistant', parts: [] };
  act(() => chat.options.onFinish?.({
    message, messages: [staff, message], isAbort: true, isDisconnect: false, isError: false, finishReason: undefined,
  }));
  fireEvent.click(send);
  expect(chat.sendMessage).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Send next queued message' }));
  expect(chat.sendMessage).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});
