/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { POST as saveLesson } from '@/app/api/ucat/learning-modules/[id]/blocks/route'
import { POST as saveTrainer } from '../route'

jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: jest.fn() }))

const enabled = process.env.IMAGE_AUTHORING_DB_INTEGRATION === '1'
;(enabled ? describe : describe.skip)('DEV-598 image authoring API with the owned database', () => {
  it('saves both editors while preserving the legacy RPC during expand and denying anonymous writes', async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!url || !anon) throw new Error('Owned database credentials required')
    execFileSync('python3', [resolve(__dirname, '../../../../../../../../scripts/verify_test_database_target.py'), url], { stdio: 'pipe' })
    const service = getServiceRoleClient()
    const { data: subject, error: subjectError } = await service.from('subjects').select('id').eq('name', 'UCAT').single()
    if (subjectError) throw subjectError
    const tutor = '00000000-0000-0000-0000-000000000010'
    const { error: roleError } = await service.from('staff_subjects').upsert({ staff_id: tutor, subject_id: subject.id }, { onConflict: 'staff_id,subject_id' })
    if (roleError) throw roleError
    const user = createSupabaseClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const login = await user.auth.signInWithPassword({ email: 'john.doe@altitutor.test', password: 'test-password' })
    if (login.error) throw login.error
    expect(login.data.user.id).toBe(tutor)
    jest.mocked(createClient).mockResolvedValue(user as unknown as Awaited<ReturnType<typeof createClient>>)
    const lessonDraft = 'a5980000-0000-4000-8000-000000000194'
    const trainerDraft = 'a5980000-0000-4000-8000-000000000195'
    const upload = async (kind: 'lesson' | 'trainer', draft: string) => {
      const { data, error } = await service.rpc('ucat_register_live_image_upload', { p_staff_id: tutor, p_draft_id: draft, p_source_kind: kind, p_file: { filename: `${kind}.png`, mimetype: 'image/png', size_bytes: 100, storage_provider: 'supabase', bucket: 'ucat-images', storage_path: `temp/${kind}-api-integration.png`, created_by: tutor } })
      if (error) throw error
      return data
    }
    const lessonImage = await upload('lesson', lessonDraft)
    const trainerImage = await upload('trainer', trainerDraft)
    const doc = (fileId: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { fileId } }] })
    const lessonId = 'f2000000-0000-4000-8000-000000000001'
    const lessonBody = { blocks: [{ block_type: 'text', index: 0, live_image_draft_id: lessonDraft, content: { body: doc(lessonImage) } }] }
    const lesson = await saveLesson(new NextRequest('http://localhost/api/ucat/learning-modules/lesson/blocks', { method: 'POST', body: JSON.stringify(lessonBody) }), { params: Promise.resolve({ id: lessonId }) })
    expect(lesson.status).toBe(200)
    const { data: links, error: linkError } = await service.from('ucat_live_authored_image_links').select('source_id,file_id').eq('source_kind', 'lesson').eq('file_id', lessonImage)
    if (linkError) throw linkError
    expect(links).toHaveLength(1)
    const trainer = await saveTrainer(new NextRequest('http://localhost/api/ucat/skill-trainer-items', { method: 'POST', body: JSON.stringify({ skillTrainerId: 'a1000001-0000-4000-8000-000000000002', content: { passage: doc(trainerImage), concept: 'clinical' }, liveImageDraftId: trainerDraft }) }))
    expect(trainer.status).toBe(200)
    const { id } = await trainer.json() as { id: string }
    const { data: item, error: itemError } = await service.from('ucat_skill_trainer_items').select('created_by,content').eq('id', id).single()
    if (itemError) throw itemError
    expect(item.created_by).toBe(tutor)
    expect(item.content).toEqual({ passage: doc(trainerImage), concept: 'clinical' })
    const { data: trainerLinks, error: trainerLinkError } = await service.from('ucat_live_authored_image_links').select('file_id').eq('source_kind', 'trainer').eq('source_id', id)
    if (trainerLinkError) throw trainerLinkError
    expect(trainerLinks).toEqual([{ file_id: trainerImage }])
    const directLesson = await user.from('ucat_learning_module_blocks').update({ content: { body: 'unauthorized' } }).eq('id', links[0].source_id).select('id')
    expect(directLesson.data ?? []).toEqual([])
    const directTrainer = await user.from('ucat_skill_trainer_items').update({ content: { concept: 'unauthorized' } }).eq('id', id).select('id')
    expect(directTrainer.data ?? []).toEqual([])
    const stored = await service.from('ucat_skill_trainer_items').select('content').eq('id', id).single()
    expect(stored.data?.content).toEqual({ passage: doc(trainerImage), concept: 'clinical' })
    const direct = await user.rpc('tutor_ucat_replace_learning_module_blocks', { p_module_id: lessonId, p_blocks: [] })
    expect(direct.error).toBeNull()
    const anonymous = createSupabaseClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    jest.mocked(createClient).mockResolvedValue(anonymous as unknown as Awaited<ReturnType<typeof createClient>>)
    expect((await saveLesson(new NextRequest('http://localhost/api/ucat/learning-modules/lesson/blocks', { method: 'POST', body: JSON.stringify(lessonBody) }), { params: Promise.resolve({ id: lessonId }) })).status).toBe(401)
    await user.auth.signOut()
  })
})
