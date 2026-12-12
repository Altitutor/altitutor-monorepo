import type { UIMessage } from 'ai';
import { z } from 'zod';
import { agentMessageDraft } from '@/features/messages/agent-draft';
import { entityIdentity } from './chat-content';
import { agentWriteName } from './write-tools';

const recordId = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
export const studentBillingHandoff = new RegExp('^/students/(' + recordId + ')\\?tab=billing$');
export const manualReviewLinks = new RegExp(
  '/(?:classes|sessions|students|parents|staff|invoices)/' + recordId + '(?:\\?tab=billing)?\\b', 'g',
);

export const staffCreationPane = { href: '/staff?create=1', title: 'Create Staff' };
export const staffInviteCreationPane = { href: '/staff?create=login', title: 'Create Staff for invitation' };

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
    const result = agentNavigationOutput.safeParse(part.output);
    if (!result.success) continue;
    const { pane } = result.data;
    if (name === 'draft_admin_message' && pane.draft) return pane;
    if (!pane.draft && (name === 'open_admin_pane' ||
      (agentWriteName.safeParse(name).success && studentBillingHandoff.test(pane.href)) ||
      (name === 'create_admin_staff' && [staffCreationPane.href, staffInviteCreationPane.href].includes(pane.href)))) return pane;
  }
}
