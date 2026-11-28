import type { ReactNode } from 'react';
import { AgentChatSessions } from '@/features/admin-ai/components/AgentChatSessions';

export default function AgentLayout({ children }: { children: ReactNode }) {
  return <AgentChatSessions>{children}</AgentChatSessions>;
}
