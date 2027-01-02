/** @jest-environment node */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@altitutor/shared";
import { checkQuotaForAction, countNewPracticeQuestionsForStudent, getQuotaUsageForStudent } from "../quota-service";

const enabled = process.env.DEV598_QUOTA_DB_INTEGRATION === "1";
type PreviewStatus = { phase: string; runtime: string; api_url: string };

function assertOwnedTarget(status: PreviewStatus, url: string, databaseUrl: string, manifest: string | undefined) {
  if (status.phase !== "ready" || status.api_url !== url || manifest !== resolve(status.runtime, "ownership.json")) throw new Error("Verified isolated development database required");
  const runtimeEnvironment = JSON.parse(readFileSync(resolve(status.runtime, "environment.json"), "utf8")) as { DATABASE_URL: string };
  if (runtimeEnvironment.DATABASE_URL !== databaseUrl) throw new Error("SQL target does not match the owned development database");
}

function ownedPgEnvironment(database: URL, environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const pgEnv: NodeJS.ProcessEnv = { ...environment, PGHOST: database.hostname, PGPORT: database.port, PGDATABASE: database.pathname.slice(1), PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) };
  delete pgEnv.PGHOSTADDR;
  delete pgEnv.PGSERVICE;
  delete pgEnv.PGSERVICEFILE;
  return pgEnv;
}

(enabled ? describe : describe.skip)("DEV-598 live work and Free quota", () => {
  it("does not pass inherited libpq target overrides to SQL", () => {
    if (!process.env.DATABASE_URL) throw new Error("Owned local database required");
    const database = new URL(process.env.DATABASE_URL);
    const pgEnv = ownedPgEnvironment(database, { ...process.env, PGHOSTADDR: "not-an-ip", PGSERVICE: "nonexistent-service", PGSERVICEFILE: "/nonexistent-service-file" });
    expect(pgEnv.PGHOST).toBe(database.hostname);
    expect(pgEnv.PGPORT).toBe(database.port);
    expect(pgEnv.PGHOSTADDR).toBeUndefined();
    expect(pgEnv.PGSERVICE).toBeUndefined();
    expect(pgEnv.PGSERVICEFILE).toBeUndefined();
  });
  it("rejects an SQL target other than the owned development database", () => {
    const repository = resolve(process.cwd(), "../..");
    const status = JSON.parse(execFileSync("python3", ["scripts/worktree_dev.py", "status"], { cwd: repository, encoding: "utf8" })) as PreviewStatus;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const databaseUrl = process.env.DATABASE_URL;
    if (!url || !databaseUrl) throw new Error("Owned local database required");
    const otherDatabase = new URL(databaseUrl);
    otherDatabase.port = otherDatabase.port === "1" ? "2" : "1";
    expect(() => assertOwnedTarget(status, url, otherDatabase.toString(), process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST)).toThrow("SQL target does not match the owned development database");
  });

  it("excludes live attempts while counting normal attempts and preserving practice limits", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const databaseUrl = process.env.DATABASE_URL;
    if (!url?.startsWith("http://127.0.0.1:") || !key || !databaseUrl || !["127.0.0.1", "localhost"].includes(new URL(databaseUrl).hostname)) throw new Error("Owned local database required");
    const repository = resolve(process.cwd(), "../..");
    const status = JSON.parse(execFileSync("python3", ["scripts/worktree_dev.py", "status"], { cwd: repository, encoding: "utf8" })) as PreviewStatus;
    assertOwnedTarget(status, url, databaseUrl, process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST);
    const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const database = new URL(databaseUrl);
    const pgEnv = ownedPgEnvironment(database, process.env);
    const sql = (statement: string) => execFileSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", statement], { encoding: "utf8", env: pgEnv }).trim();
    const student = "10000000-0000-0000-0000-000000000001";
    const session = "50000000-0000-0000-0000-000000000005";
    const liveMock = randomUUID(), studyMock = randomUUID(), liveSet = randomUUID(), studySet = randomUUID(), livePractice = randomUUID(), studyPractice = randomUUID();
    const assets = JSON.parse(sql(`SELECT jsonb_build_object(
      'mock', (SELECT id FROM public.ucat_mocks m WHERE status='published' AND deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('${student}','mock',id) ORDER BY id LIMIT 1),
      'set', (SELECT id FROM public.question_sets s WHERE status='published' AND deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('${student}','question_set',id) ORDER BY id LIMIT 1),
      'questions', (SELECT jsonb_agg(id) FROM (SELECT q.id FROM public.ucat_questions q WHERE q.deleted_at IS NULL AND q.answer_scheme='single_choice' AND NOT public.student_has_in_person_ucat_session_resource('${student}','question',q.id) AND NOT EXISTS (SELECT 1 FROM public.student_question_attempts a WHERE a.student_id='${student}' AND a.question_id=q.id AND a.student_practice_session_id IS NOT NULL AND a.first_seen_at IS NOT NULL) ORDER BY q.id LIMIT 2) available),
      'section', (SELECT id FROM public.ucat_sections ORDER BY id LIMIT 1))`)) as { mock: string; set: string; questions: string[]; section: string };
    expect(assets.questions).toHaveLength(2);
    const [liveQuestion, studyQuestion] = assets.questions;
    const usage = async () => {
      const result = await getQuotaUsageForStudent(db, student);
      if (!result || result.isQuotaExempt) throw new Error("Free student fixture required");
      return Object.fromEntries(result.areas.map((area) => [area.area, area.used]));
    };
    const config = JSON.parse(sql("SELECT row_to_json(selected) FROM (SELECT id, free_practice_limit FROM public.ucat_subscription_config ORDER BY created_at LIMIT 1) selected")) as { id: string; free_practice_limit: number };
    const otherConfig = randomUUID();
    try {
      sql(`INSERT INTO public.ucat_subscription_config (id,free_practice_limit,created_at) SELECT '${otherConfig}',77,max(created_at)+interval '1 year' FROM public.ucat_subscription_config`);
      sql(`UPDATE public.ucat_subscription_config SET free_practice_limit=1 WHERE id='${config.id}'`);
      expect(sql(`SELECT free_practice_limit FROM public.ucat_subscription_config WHERE id='${otherConfig}'`)).toBe("77");
      const baseline = await usage();
      sql(`BEGIN;
        INSERT INTO public.student_ucat_mock_attempts (id,student_id,ucat_mock_id,live_session_id,completed_at) VALUES ('${liveMock}','${student}','${assets.mock}','${session}',now());
        INSERT INTO public.student_question_set_attempts (id,student_id,question_set_id,live_session_id,completed_at,effective_timing_mode,timing_source) VALUES ('${liveSet}','${student}','${assets.set}','${session}',now(),'untimed','set_default');
        INSERT INTO public.student_practice_sessions (id,student_id,ucat_section_id,section_key,live_session_id,completed_at) VALUES ('${livePractice}','${student}','${assets.section}','verbal-reasoning','${session}',now());
        INSERT INTO public.student_question_attempts (student_id,student_practice_session_id,question_id,live_session_id,first_seen_at,answer_snapshot) VALUES ('${student}','${livePractice}','${liveQuestion}','${session}',now(),jsonb_build_object('type','ucat_response_v1','questionId','${liveQuestion}','answerScheme','single_choice','response',jsonb_build_object('kind','single_select','selectedOptionId',null)));
        COMMIT;`);
      expect(await usage()).toEqual(baseline);
      expect(await countNewPracticeQuestionsForStudent(db, student, [liveQuestion])).toBe(1);
      sql(`BEGIN;
        UPDATE public.ucat_subscription_config SET free_practice_limit=100 WHERE id='${config.id}';
        INSERT INTO public.student_ucat_mock_attempts (id,student_id,ucat_mock_id,completed_at) VALUES ('${studyMock}','${student}','${assets.mock}',now());
        INSERT INTO public.student_question_set_attempts (id,student_id,question_set_id,completed_at,effective_timing_mode,timing_source) VALUES ('${studySet}','${student}','${assets.set}',now(),'untimed','set_default');
        INSERT INTO public.student_practice_sessions (id,student_id,ucat_section_id,section_key,completed_at) VALUES ('${studyPractice}','${student}','${assets.section}','verbal-reasoning',now());
        INSERT INTO public.student_question_attempts (student_id,student_practice_session_id,question_id,first_seen_at,answer_snapshot) VALUES ('${student}','${studyPractice}','${studyQuestion}',now(),jsonb_build_object('type','ucat_response_v1','questionId','${studyQuestion}','answerScheme','single_choice','response',jsonb_build_object('kind','single_select','selectedOptionId',null)));
        UPDATE public.ucat_subscription_config SET free_practice_limit=1 WHERE id='${config.id}';
        COMMIT;`);
      expect(sql(`SELECT free_practice_limit FROM public.ucat_subscription_config WHERE id='${otherConfig}'`)).toBe("77");
      const after = await usage();
      expect(after.mocks).toBe(baseline.mocks + 1);
      expect(after.sets).toBe(baseline.sets + 1);
      expect(after.practice).toBe(baseline.practice + 1);
      expect(await countNewPracticeQuestionsForStudent(db, student, [liveQuestion])).toBe(1);
      expect(await countNewPracticeQuestionsForStudent(db, student, [studyQuestion])).toBe(0);
      expect((await checkQuotaForAction(db, student, "practice", { practiceQuestionId: liveQuestion, hasAnswer: true })).allowed).toBe(false);
      expect((await checkQuotaForAction(db, student, "practice", { practiceQuestionId: studyQuestion, hasAnswer: true })).allowed).toBe(true);
    } finally {
      sql(`DELETE FROM public.student_practice_sessions WHERE id IN ('${livePractice}','${studyPractice}'); DELETE FROM public.student_question_set_attempts WHERE id IN ('${liveSet}','${studySet}'); DELETE FROM public.student_ucat_mock_attempts WHERE id IN ('${liveMock}','${studyMock}'); UPDATE public.ucat_subscription_config SET free_practice_limit=${config.free_practice_limit} WHERE id='${config.id}'; DELETE FROM public.ucat_subscription_config WHERE id='${otherConfig}';`);
    }
    expect(Number(sql(`SELECT free_practice_limit FROM public.ucat_subscription_config WHERE id='${config.id}'`))).toBe(config.free_practice_limit);
    expect(sql(`SELECT count(*) FROM public.ucat_subscription_config WHERE id='${otherConfig}'`)).toBe("0");
  }, 30000);
});
