'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@altitutor/ui';
import { decideAgentWrite } from '../server/actions';
import { referenceKey } from '@/shared/utils/entityReference';
import { EntityChip, formatComposerNode } from './AgentMessage';
import type { WriteProposal, WriteValue } from '../server/write-proposals';

function Value({ value }: { value: WriteValue }) {
  if (value.document) return <div className="mt-1 space-y-1 break-words">
    {formatComposerNode(value.document, new Map(value.chips.map((chip) => [referenceKey(chip), chip])))}
  </div>;
  return <>
    {value.chips.map((chip) => <EntityChip key={chip.id} entity={chip} />)}
    {value.text && <span className="whitespace-pre-wrap break-words">{value.text}</span>}
  </>;
}

const stateLabels = {
  pending: 'Approval required',
  applied: 'Applied',
  declined: 'Declined',
  expired: 'Expired',
  failed: 'Could not apply',
} as const;

export function WriteApprovalCard({ proposal, threadId, archived }: {
  proposal: WriteProposal; threadId: string; archived: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState('');
  const project = proposal.changes.find(({ key, after }) => (key === 'project_id' || key === 'issue_id') && after.chips.length);
  const assignee = proposal.changes.find(({ key }) => key === 'assigned_to');
  const status = proposal.changes.find(({ key }) => key === 'status');
  const linked = proposal.changes.find(({ key, after }) => key === 'target_id' && after.chips.length);
  const due = proposal.changes.find(({ key }) => key === 'due_date');
  const actionable = proposal.state === 'pending' && !archived;
  function decide(approve: boolean) {
    setFailure('');
    startTransition(async () => {
      const error = await decideAgentWrite(threadId, proposal.id, approve);
      if (error) setFailure(error);
      else router.refresh();
    });
  }

  return (
    <section aria-label="Write approval" className="ml-10 space-y-3 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <ShieldCheck className="size-4" aria-hidden />
        {stateLabels[proposal.state as keyof typeof stateLabels] ?? proposal.state}
      </div>
      <p className="leading-relaxed">
        {proposal.verb} {proposal.noun}{' '}
        {proposal.target ? <EntityChip entity={proposal.target} />
          : proposal.href ? <Link href={proposal.href} className="font-medium underline">{proposal.title ?? "Open record"}</Link>
          : proposal.title ? <strong>“{proposal.title}”</strong> : null}
        {project && <> in <Value value={project.after} /></>}
        {linked && <> on <Value value={linked.after} /></>}
        {status && <> with status <Value value={status.after} /></>}
        {assignee && (assignee.after.text === 'Cleared' ? ' and clear the assignee' : <> and assign it to <Value value={assignee.after} /></>)}
        {due && (due.after.text === 'Cleared' ? ' and clear the due date' : <> with a due date of <Value value={due.after} /></>)}
        {actionable ? '?' : '.'}
      </p>
      {proposal.skills?.map((skill) => (
        <p key={skill.id} className="text-muted-foreground">
          Published skill <Link href={skill.href} className="underline">{skill.title}</Link> · revision {skill.revision}
          {skill.currentlyPublished === false && ' · no longer published'}
        </p>
      ))}
      <details open={actionable}>
        <summary className="cursor-pointer text-muted-foreground">Review exact changes</summary>
        <dl className="mt-2 grid gap-2">
          {proposal.changes.map(({ key, label, before, after }) => (
            <div key={key} className="min-w-0 rounded-md bg-muted/50 px-3 py-2">
              <dt className="font-medium capitalize">{label}</dt>
              {before && <dd className="text-muted-foreground">Before <Value value={before} /></dd>}
              <dd>{before && 'After '}<Value value={after} /></dd>
            </div>
          ))}
        </dl>
      </details>
      {proposal.receipt && <p role="status">{proposal.receipt}</p>}
      {Boolean(proposal.relatedSessions?.length) && (
        <ul aria-label="Affected Sessions" className="space-y-1">
          {proposal.relatedSessions?.map(({ href, label }) => (
            <li key={href + label}><Link href={href} className="underline">{label}</Link></li>
          ))}
        </ul>
      )}
      {Boolean(proposal.billingAdjustments?.length) && (
        <ul aria-label="Billing adjustments" className="space-y-1">
          {proposal.billingAdjustments?.map((adjustment) => (
            <li key={adjustment.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="capitalize">{adjustment.label}</span>
              <span className="text-muted-foreground">{adjustment.status}</span>
              {adjustment.needsReview && <span className="text-xs text-muted-foreground">
                Adjustment <code>{adjustment.id}</code>
              </span>}
              {adjustment.href && <Link href={adjustment.href} className="underline">{adjustment.linkText}</Link>}
            </li>
          ))}
        </ul>
      )}
      {(failure || proposal.failure) && <p role="alert" className="text-destructive">{failure || proposal.failure}</p>}
      {actionable && (
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={pending} onClick={() => decide(true)}>Approve once</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => decide(false)}>Decline</Button>
        </div>
      )}
    </section>
  );
}
