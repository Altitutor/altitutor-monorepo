import 'server-only';
import { entityIdentity } from '../chat-content';
import { agentEntityInfo } from './references';

import { referenceDetails } from '@/features/entity-references/server/details';
import { paneHref, paneRecordHref } from '@/shared/components/pane-workspace/pane-routing';
import { agentNavigationInput, agentNavigationOutput, agentPages } from '../navigation';
import type { getAdminAiClient } from './settings';
import type { z } from 'zod';

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;

function withSection(href: string, anchor: string | undefined) {
  if (!anchor) return href;
  const url = new URL(href, 'https://admin.invalid');
  url.searchParams.set('paneSection', anchor);
  return url.pathname + url.search + url.hash;
}

export async function resolveAgentNavigation(client: AdminClient, input: z.infer<typeof agentNavigationInput>) {
  if (input.page) {
    const page = agentPages[input.page];
    return { pane: { ...page, href: withSection(page.href, input.anchor) } };
  }
  if (!input.record) return { error: 'Choose a page or record.' };
  const { type, id } = input.record;
  const details = await referenceDetails(client, type, id);
  if (!details) return { error: 'That record could not be found.' };

  const destination = details.destination;
  const href = paneHref(destination?.kind === 'messages' ? `/messages?${destination.query}`
    : destination?.kind === 'email' ? `/email/${encodeURIComponent(destination.id)}${destination.query ? `?${destination.query}` : ''}`
    : details.href ?? paneRecordHref(type, id));
  if (!href) return { error: 'That record does not have an Admin page.' };

  const title = (details.destination?.kind === 'messages' ? 'Messages' : details.title).slice(0, 160);
  return agentNavigationOutput.parse({ pane: { title, href: withSection(href, input.anchor) } });
}

const paneEntityTypes: Record<string, string> = {
  students: 'student', parents: 'parent', staff: 'staff', classes: 'class',
  sessions: 'session', tasks: 'task', issues: 'issue', projects: 'project',
  documents: 'note', invoices: 'invoice', subjects: 'subject', topics: 'topic',
  'admin-shifts': 'adminShift',
};

export async function describeOtherPanes(client: AdminClient, panes: { href: string; ready: boolean; targetVisible?: boolean }[]) {
  const descriptions = await Promise.all(panes.map(async ({ href, ready, targetVisible }) => {
    const route = paneHref(href);
    if (!route) return null;
    const url = new URL(route, 'https://admin.invalid');
    const [, root, id] = url.pathname.split('/');
    const page = Object.values(agentPages).find((item) => item.href === '/' + root)?.title ?? root.replaceAll('-', ' ');
    const candidate = root === 'messages'
      ? { type: 'message', id: url.searchParams.get('message') }
      : root === 'email' ? { type: 'email', id: url.searchParams.get('message') ?? id }
        : { type: paneEntityTypes[root], id };
    const parsed = entityIdentity.safeParse(candidate);
    const record = ready && parsed.success ? await agentEntityInfo(client, parsed.data) : null;
    return {
      page,
      status: ready ? 'open' : 'loading',
      section: url.searchParams.get('paneSection')?.slice(0, 80),
      targetVisible,
      ...(record ? { record } : {}),
    };
  }));
  return descriptions.filter((pane) => pane !== null);
}
