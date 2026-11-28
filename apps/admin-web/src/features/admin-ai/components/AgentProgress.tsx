'use client';

import { useEffect, useState } from 'react';
import type { AgentChatMessage } from '../chat-content';

export function agentProgress(message: AgentChatMessage | undefined, submitted: boolean) {
  if (submitted || message?.role !== 'assistant') {
    return { phase: 'waiting', key: message?.id ?? 'submitted' } as const;
  }

  const parts = message.parts;
  const currentStep = parts.slice(parts.findLastIndex(({ type }) => type === 'step-start') + 1);
  if (currentStep.some((part) => 'toolCallId' in part &&
    (part.state === 'input-streaming' || part.state === 'input-available'))) return null;
  if (currentStep.some((part) => part.type === 'text' && part.text.trim())) return null;

  const progress = message.metadata?.progress;
  return {
    phase: progress?.phase ?? 'waiting',
    key: `${message.id}:${progress?.revision ?? 0}:${parts.length}`,
  };
}

export function AgentProgress({ phase, modelName }: { phase: 'waiting' | 'thinking'; modelName: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (phase !== 'waiting') return;
    const timeout = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timeout);
  }, [phase]);

  return (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center">
        <span className="size-3 rounded-full bg-foreground/65 motion-safe:animate-pulse" />
      </span>
      <p role="status" className="text-sm text-muted-foreground">
        {phase === 'thinking' ? 'Thinking…' : slow
          ? `Still waiting for ${modelName}. You can stop this request.`
          : `Waiting for ${modelName}…`}
      </p>
    </div>
  );
}
