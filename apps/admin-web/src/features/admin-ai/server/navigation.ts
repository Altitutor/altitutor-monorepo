import 'server-only';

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
