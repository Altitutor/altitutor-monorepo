/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { NextRequest } from 'next/server'
import { POST as upload } from '@/app/api/ucat/images/route'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { POST as present } from '../../present/route'
import { GET as source } from '../route'

jest.mock('@/features/ucat/shared/server/guard', () => ({ requireUcatTutor: async () => ({ ok: true }) }))
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async (name: string) => ({ data: name === 'current_tutor_id' ? '00000000-0000-0000-0000-000000000010' : true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 new Lesson and trainer image uploads', () => {
  it('saves, signs and retrieves fresh images but denies unlinked references', async () => {
    const localUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const db = process.env.DATABASE_URL
    if (!localUrl?.startsWith('http://127.0.0.1:') || !db?.includes('127.0.0.1')) throw new Error('Owned local database required')
    const env = { ...process.env }
    delete env.PGHOSTADDR
    delete env.PGSERVICE
    delete env.PGSERVICEFILE
    const sql = (statement: string) => execFileSync('psql', [db, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', statement], { encoding: 'utf8', env }).trim()
    const tutor = '00000000-0000-0000-0000-000000000010'
    const sessionId = randomUUID()
    const lessonBlock = randomUUID()
    const trainerBlock = randomUUID()
    const lessonDraft = randomUUID()
    const trainerDraft = randomUUID()
    const bytes = await readFile(resolve(process.cwd(), '../ucat-app/assets/images/icon.png'))
    const service = getServiceRoleClient()
    const uploads: Array<{ fileId: string; storagePath: string }> = []
    async function uploadImage(kind: 'lesson' | 'trainer', draft: string) {
      const form = new FormData()
      form.set('file', new File([bytes], `${kind}.png`, { type: 'image/png' }))
      form.set('liveImageDraftId', draft)
      form.set('liveImageSourceKind', kind)
      const response = await upload(new NextRequest('http://localhost/api/ucat/images', { method: 'POST', body: form }))
      expect(response.status).toBe(200)
      const result = await response.json() as { fileId: string; storagePath: string }
      expect(result.fileId).toMatch(/^[0-9a-f-]{36}$/)
      uploads.push(result)
      return result
    }
    const claims = `SELECT set_config('request.jwt.claims','{"sub":"${tutor}","role":"authenticated"}',false);`
    const doc = (id: string) => `jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId','${id}'))))`
    const context = { params: Promise.resolve({ sessionId }) }
    const select = (body: object) => present(new Request('http://localhost/cast/present', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), context)
    try {
      const lesson = await uploadImage('lesson', lessonDraft)
      const trainer = await uploadImage('trainer', trainerDraft)
      sql(`${claims} INSERT INTO public.staff_subjects(staff_id,subject_id) SELECT '${tutor}',id FROM public.subjects WHERE name='UCAT' ON CONFLICT DO NOTHING;
        SELECT public.tutor_ucat_replace_learning_module_blocks_with_live_images('f2000000-0000-4000-8000-000000000001',jsonb_build_array(
          jsonb_build_object('block_type','text','index',0,'live_image_draft_id','${lessonDraft}','content',jsonb_build_object('body',${doc(lesson.fileId)})),
          jsonb_build_object('block_type','text','index',1,'live_image_draft_id','a5980000-0000-4000-8000-000000000186','content',jsonb_build_object('body',${doc(lesson.fileId)}))));
        INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status) SELECT '${sessionId}',template.class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),template.type,latest.start_at+interval '1 day',latest.start_at+interval '1 day'+(template.end_at-template.start_at),'ACTIVE' FROM public.sessions template CROSS JOIN LATERAL (SELECT max(existing.start_at) AS start_at FROM public.sessions existing WHERE existing.class_id=template.class_id) latest WHERE template.id='50000000-0000-0000-0000-000000000005';
        INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('${sessionId}','${tutor}','MAIN_TUTOR');
        INSERT INTO public.ucat_live_sessions(session_id) VALUES ('${sessionId}');
        INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('${sessionId}','${tutor}');
        INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('${lessonBlock}','${sessionId}',0,'learning-module','f2000000-0000-4000-8000-000000000001');
        UPDATE public.ucat_live_sessions SET active_block_id='${lessonBlock}',revision=1 WHERE session_id='${sessionId}';`)
      const trainerId = sql(`${claims} SELECT public.tutor_ucat_upsert_skill_trainer_item_with_live_images(NULL,'a1000001-0000-4000-8000-000000000002',jsonb_build_object('passage',${doc(trainer.fileId)},'concept','clinical'),NULL,true,'${trainerDraft}');`).split('\n').pop()!
      const placement = (index: number) => sql(`SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='f2000000-0000-4000-8000-000000000001' AND index=${index} AND deleted_at IS NULL`)
      const fresh = await select({ kind: 'content', blockId: lessonBlock, moduleBlockId: placement(0) })
      expect(fresh.status).toBe(200)
      const verifyImage = async (generation: number, expected: string) => {
        const response = await source(new Request(`http://localhost/cast/source?generation=${generation}`), context)
        expect(response.status).toBe(200)
        const payload = await response.json()
        const image = payload.projection.stemRich.content[0]
        expect(image.attrs.fileId).toBe(expected)
        const signed = new URL(image.attrs.src)
        expect(signed.origin).toBe(new URL(localUrl).origin)
        const loaded = await fetch(signed)
        expect(loaded.status).toBe(200)
        expect(Buffer.from(await loaded.arrayBuffer())).toEqual(bytes)
      }
      const generation = (await fresh.json()).generation as number
      await verifyImage(generation, lesson.fileId)
      expect((await select({ kind: 'content', blockId: lessonBlock, moduleBlockId: placement(1) })).status).toBe(409)
      sql(`DELETE FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND file_id='${lesson.fileId}'`)
      expect((await source(new Request(`http://localhost/cast/source?generation=${generation}`), context)).status).toBe(409)
      sql(`INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id,trainer_item_ids) VALUES ('${trainerBlock}','${sessionId}',1,'skill-trainer','a1000001-0000-4000-8000-000000000002',ARRAY['${trainerId}'::uuid]); UPDATE public.ucat_live_sessions SET active_block_id='${trainerBlock}',revision=2 WHERE session_id='${sessionId}';`)
      const trainerSelected = await select({ kind: 'trainer', blockId: trainerBlock, itemId: trainerId, moduleBlockId: null })
      expect(trainerSelected.status).toBe(200)
      const trainerGeneration = (await trainerSelected.json()).generation as number
      await verifyImage(trainerGeneration, trainer.fileId)
      sql(`DELETE FROM public.ucat_live_authored_image_links WHERE source_kind='trainer' AND file_id='${trainer.fileId}'`)
      expect((await source(new Request(`http://localhost/cast/source?generation=${trainerGeneration}`), context)).status).toBe(409)
    } finally {
      for (const item of uploads) {
        const removed = await service.storage.from('ucat-images').remove([item.storagePath])
        expect(removed.error).toBeNull()
        const deleted = await service.from('files').delete().eq('id', item.fileId)
        expect(deleted.error).toBeNull()
      }
    }
  })
})
