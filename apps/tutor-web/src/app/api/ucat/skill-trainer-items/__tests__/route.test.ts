/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server'
import { POST } from '../route'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

jest.mock('@/features/ucat/shared/server/guard', () => ({ requireUcatTutor: jest.fn() }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: jest.fn() }))

const tutor = '00000000-0000-0000-0000-000000000010'
const trainer = 'a1000001-0000-4000-8000-000000000002'
const draft = 'a5980000-0000-4000-8000-000000000192'
const save = (body: object) => POST(new NextRequest('http://localhost/api/ucat/skill-trainer-items', { method: 'POST', body: JSON.stringify(body) }))

describe('DEV-598 image authoring API boundary', () => {
  const rpc = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(requireUcatTutor).mockResolvedValue({ ok: true, actorUserId: tutor } as Awaited<ReturnType<typeof requireUcatTutor>>)
    jest.mocked(getServiceRoleClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getServiceRoleClient>)
    rpc.mockResolvedValue({ data: 'saved-item', error: null })
  })
  it('uses the verified actor, not a caller-supplied actor, for image and ordinary saves', async () => {
    const response = await save({ actorUserId: 'attacker', skillTrainerId: trainer, content: { concept: 'clinical' }, liveImageDraftId: draft })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: 'saved-item' })
    expect(rpc).toHaveBeenCalledWith('ucat_api_upsert_skill_trainer_item', expect.objectContaining({ p_actor_user_id: tutor, p_with_image_draft: true, p_draft_id: draft }))
    await save({ skillTrainerId: trainer, content: { concept: 'clinical' } })
    expect(rpc).toHaveBeenLastCalledWith('ucat_api_upsert_skill_trainer_item', expect.objectContaining({ p_actor_user_id: tutor, p_with_image_draft: false, p_draft_id: null }))
  })
  it('does not create a privileged client for a rejected caller', async () => {
    jest.mocked(requireUcatTutor).mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) })
    expect((await save({ skillTrainerId: trainer })).status).toBe(403)
    expect(getServiceRoleClient).not.toHaveBeenCalled()
  })
})
