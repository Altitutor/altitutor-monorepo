import type { UIMessage } from 'ai';
import { z } from 'zod';
import { agentMessageDraft } from '@/features/messages/agent-draft';
import { entityIdentity } from './chat-content';

export const agentPages = {
  dashboard: { href: '/dashboard', title: 'Home' },
  sessions: { href: '/sessions', title: 'Sessions' },
  messages: { href: '/messages', title: 'Messages' },
  email: { href: '/email', title: 'Email' },
  students: { href: '/students', title: 'Students' },
  parents: { href: '/parents', title: 'Parents' },
  staff: { href: '/staff', title: 'Staff' },
  classes: { href: '/classes', title: 'Classes' },
  onboarding: { href: '/trial-students', title: 'Onboarding' },
  tasks: { href: '/tasks', title: 'Tasks' },
  issues: { href: '/issues', title: 'Issues' },
  projects: { href: '/projects', title: 'Projects' },
  documents: { href: '/files', title: 'Files' },
  subjects: { href: '/subjects', title: 'Subjects' },
  billing: { href: '/billing', title: 'Billing' },
  reports: { href: '/reports', title: 'Reports' },
} as const;

const anchor = z.string().regex(/^[a-z][a-z0-9-]{0,79}$/i).optional()
  .describe('An existing section anchor in the page, without the hash. Session detail anchors include students, staff, and tutor-log when present. For a specific message, use the message entity instead.');

export const agentNavigationInput = z.object({
  page: z.enum(Object.keys(agentPages) as [keyof typeof agentPages, ...(keyof typeof agentPages)[]]).optional(),
  record: entityIdentity.optional(),
  anchor,
}).strict().refine(({ page, record }) => Boolean(page) !== Boolean(record), {
  message: 'Provide a page or a record.',
});

export const agentNavigationOutput = z.object({
  pane: z.object({ href: z.string().max(1600), title: z.string().min(1).max(160), draft: agentMessageDraft.optional() }),
});

export function readAgentPaneTarget(parts: UIMessage['parts']) {
  for (const part of parts) {
    if (!('toolCallId' in part) || part.state !== 'output-available') continue;
    const name = part.type === 'dynamic-tool' ? part.toolName : part.type.slice(5);
    if (name !== 'open_admin_pane' && name !== 'draft_admin_message') continue;
    const result = agentNavigationOutput.safeParse(part.output);
    if (result.success && (name === 'draft_admin_message') === Boolean(result.data.pane.draft)) return result.data.pane;
  }
}
