/** @jest-environment node */
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServerClient } from '@/lib/supabase/server'
import { GET as getHistory } from '../attempts/route'
import { GET as getPracticeReview } from '../practice-sessions/[id]/route'
import { GET as getSetReview } from '../set-attempts/[id]/route'
import { GET as getMockReview } from '../mock-attempts/[id]/route'

jest.mock('server-only', () => ({}))
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: jest.fn() }))

const enabled = process.env.LIVE_PROGRESS_REVIEW_DB_INTEGRATION === '1'
;(enabled ? describe : describe.skip)('DEV-598 Progress review availability against the owned database', () => {
  it('keeps completed scores visible while withholding review until End', async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const phase = process.env.LIVE_PROGRESS_REVIEW_PHASE
    if (!url || !anon || !['live', 'ended'].includes(phase ?? '')) throw new Error('Owned database and phase required')
    execFileSync('python3', [resolve(__dirname, '../../../../../../../../scripts/verify_test_database_target.py'), url], { stdio: 'pipe' })
    const user = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const login = await user.auth.signInWithPassword({ email: 'alice.williams@student.test', password: 'test-password' })
    if (login.error) throw login.error
    jest.mocked(getSupabaseServerClient).mockResolvedValue(user as unknown as Awaited<ReturnType<typeof getSupabaseServerClient>>)
    const response = await getHistory(new Request('http://localhost/api/ucat/progress/attempts?source=all&pageSize=50'))
    expect(response.status).toBe(200)
    const { attempts } = await response.json() as { attempts: { id: string; reviewAvailable: boolean; scorePoints: number; totalPoints: number }[] }
    const liveIds = [
      'b5980000-0000-4000-8000-000000000101',
      'b5980000-0000-4000-8000-000000000102',
      'b5980000-0000-4000-8000-000000000105',
    ]
    for (const id of liveIds) {
      const attempt = attempts.find((item) => item.id === id)
      expect(attempt).toMatchObject({ scorePoints: 1, totalPoints: 2, reviewAvailable: phase === 'ended' })
    }
    for (const id of ['b5980000-0000-4000-8000-000000000104', 'b5980000-0000-4000-8000-000000000106']) {
      expect(attempts.find((item) => item.id === id)?.reviewAvailable).toBe(true)
    }
    for (const [id, getReview] of [[liveIds[0], getMockReview], [liveIds[1], getSetReview], [liveIds[2], getPracticeReview]] as const) {
      const detail = await getReview(new Request(`http://localhost/api/ucat/progress/review/${id}`), { params: Promise.resolve({ id }) })
      const body = await detail.json() as { stemsSnapshot?: unknown[]; questionAttempts?: { score: number | null }[] }
      if (phase === 'ended') {
        expect(detail.status).toBe(200)
        expect(body.questionAttempts).toHaveLength(1)
        expect(body.questionAttempts?.[0].score).toBe(1)
      } else {
        expect([200, 404]).toContain(detail.status)
        expect(body.stemsSnapshot ?? []).toEqual([])
        expect(body.questionAttempts ?? []).toEqual([])
      }
    }
    await user.auth.signOut()
  })
})
