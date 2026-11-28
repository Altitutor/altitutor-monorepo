import { act, render, screen } from '@testing-library/react';
import type { AgentChatMessage } from '../../chat-content';
import { AgentProgress, agentProgress } from '../AgentProgress';

const assistant: AgentChatMessage = { id: 'reply', role: 'assistant', parts: [{ type: 'step-start' }] };

it('only labels provider-reported reasoning as thinking and leaves active tool work to its own indicator', () => {
  expect(agentProgress(assistant, false)?.phase).toBe('waiting');
  const thinking: AgentChatMessage = { ...assistant, metadata: { progress: { phase: 'thinking', revision: 2 } } };
  expect(agentProgress(thinking, false)?.phase).toBe('thinking');
  expect(agentProgress({
    ...thinking,
    parts: [...thinking.parts, {
      type: 'dynamic-tool', toolName: 'discover_admin_data', toolCallId: 'tool', state: 'input-available', input: {},
    }],
  }, false)).toBeNull();
});

it('clears the previous slow warning when progress resumes and waits a fresh interval for the next gap', () => {
  jest.useFakeTimers();
  try {
    const first = agentProgress(assistant, false)!;
    const { rerender } = render(<AgentProgress key={first.key} phase={first.phase} modelName="Luna" />);
    act(() => jest.advanceTimersByTime(8000));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for Luna');

    const second = agentProgress({ ...assistant, metadata: { progress: { phase: 'thinking', revision: 2 } } }, false)!;
    rerender(<AgentProgress key={second.key} phase={second.phase} modelName="Luna" />);
    act(() => jest.advanceTimersByTime(10000));
    expect(screen.getByRole('status')).toHaveTextContent('Thinking…');

    const third = agentProgress({ ...assistant, metadata: { progress: { phase: 'waiting', revision: 3 } } }, false)!;
    rerender(<AgentProgress key={third.key} phase={third.phase} modelName="Luna" />);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Luna…');
    act(() => jest.advanceTimersByTime(7999));
    expect(screen.getByRole('status')).not.toHaveTextContent('Still waiting');
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting for Luna');
  } finally {
    jest.useRealTimers();
  }
});
