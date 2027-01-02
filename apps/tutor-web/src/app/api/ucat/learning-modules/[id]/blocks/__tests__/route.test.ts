/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server'
import { POST } from '../route'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

jest.mock('@/features/ucat/shared/server/guard', () => ({ requireUcatTutor: jest.fn() }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: jest.fn() }))

const tutor = '00000000-0000-0000-0000-000000000010'
const moduleId = 'f2000000-0000-4000-8000-000000000001'
const draft = 'a5980000-0000-4000-8000-000000000191'
const save = (body: object) => POST(new NextRequest('http://localhost/api/ucat/learning-modules/lesson/blocks', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: moduleId }) })

describe('DEV-598 image authoring API boundary', () => {
  const rpc = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(requireUcatTutor).mockResolvedValue({ ok: true, actorUserId: tutor } as Awaited<ReturnType<typeof requireUcatTutor>>)
    jest.mocked(getServiceRoleClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getServiceRoleClient>)
    rpc.mockResolvedValue({ data: null, error: null })
  })
  it('uses the verified actor for image and ordinary lesson saves', async () => {
    const blocks = [{ block_type: 'text', live_image_draft_id: draft, content: { body: { type: 'doc', content: [] } } }]
    const response = await save({ actorUserId: 'attacker', blocks })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('ucat_api_replace_learning_module_blocks', { p_actor_user_id: tutor, p_module_id: moduleId, p_blocks: blocks, p_with_image_drafts: true })
    await save({ blocks: [] })
    expect(rpc).toHaveBeenLastCalledWith('ucat_api_replace_learning_module_blocks', { p_actor_user_id: tutor, p_module_id: moduleId, p_blocks: [], p_with_image_drafts: false })
  })
  it('does not create a privileged client for a rejected caller', async () => {
    jest.mocked(requireUcatTutor).mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) })
    expect((await save({ blocks: [] })).status).toBe(403)
    expect(getServiceRoleClient).not.toHaveBeenCalled()
  })
})
