import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import type { FormBlock } from '@altitutor/shared';
import { openWorkspaceForm } from '@/features/forms/server/workspace-form';
import { FormPdfDocument } from '@/features/forms/server/FormPdfDocument';

export const runtime = 'nodejs';

function filename(value: string) {
  const safe = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${safe || 'form'}.pdf`;
}

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await openWorkspaceForm(params.id);
  if ('response' in auth) return auth.response;

  const { form } = auth;
  if (!form.latest_published_version_id) return Response.json({ error: 'Publish this form before downloading it.' }, { status: 409 });

  const { data: version, error: versionError } = await auth.db
    .from('form_versions')
    .select('blocks, version_number, name')
    .eq('id', form.latest_published_version_id)
    .single();
  if (versionError || !version) return Response.json({ error: versionError?.message ?? 'Published version not found' }, { status: 404 });

  const buffer = await renderToBuffer(
    <FormPdfDocument
      formName={version.name ?? form.name}
      versionNumber={version.version_number}
      blocks={(Array.isArray(version.blocks) ? version.blocks : []) as unknown as FormBlock[]}
    />,
  );

  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename(version.name ?? form.name)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
