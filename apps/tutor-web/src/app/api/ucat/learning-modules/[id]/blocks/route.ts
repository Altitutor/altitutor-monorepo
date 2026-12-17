import { NextRequest, NextResponse } from 'next/server'
import { requireUcatTutor, type UcatTutorSupabaseClient } from '@/features/ucat/shared/server/guard'

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const access = await requireUcatTutor()
  if (!access.ok) return access.response

  try {
    const body = await request.json()
    const client = access.userClient as unknown as UcatTutorSupabaseClient

    const blocks = body.blocks ?? []
    const withImageDrafts = Array.isArray(blocks) && blocks.some((block: unknown) =>
      typeof block === 'object' && block !== null && 'live_image_draft_id' in block,
    )
    const { error } = await client.rpc(withImageDrafts ? 'tutor_ucat_replace_learning_module_blocks_with_live_images' : 'tutor_ucat_replace_learning_module_blocks', {
      p_module_id: params.id,
      p_blocks: blocks,
    })

    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json({ error: 'Invalid request payload', details: String(error) }, { status: 400 })
  }
}
