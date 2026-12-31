// Run with pnpm dev:isolated exec -- node scripts/tests/ucat-practice-completion-race.mjs <private fixture JSON path>.
// The fixture contains the email and password of a student from the owned UCAT seed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const api = process.env.SUPABASE_URL;
const portal = process.env.NEXT_PUBLIC_UCAT_URL;
const manifest = process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST;
assert.ok(api && portal && manifest, "Run only in the owned UCAT development runtime");
const owned = JSON.parse(readFileSync(join(dirname(manifest), "environment.json"), "utf8"));
assert.ok(["SUPABASE_URL", "DATABASE_URL", "NEXT_PUBLIC_UCAT_URL"].every(
  (key) => owned[key] && owned[key] === process.env[key],
), "API, portal and SQL targets must match the owned runtime");
const verified = spawnSync("python3", ["scripts/verify_test_database_target.py", api]);
assert.equal(verified.status, 0, "Owned database and foreground consumer verification failed");
assert.ok(process.argv[2], "Provide the private seeded login fixture path");
const { email, password } = JSON.parse(readFileSync(process.argv[2], "utf8"));

const db = new URL(process.env.DATABASE_URL);
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname), "SQL must use loopback");
const sqlEnv = {
  ...process.env,
  PGHOST: db.hostname,
  PGPORT: db.port,
  PGUSER: decodeURIComponent(db.username),
  PGPASSWORD: decodeURIComponent(db.password),
  PGDATABASE: db.pathname.slice(1),
  PGCONNECT_TIMEOUT: "5",
};
const psqlArgs = ["-XwqAt", "-v", "ON_ERROR_STOP=1"];
const sql = (statement) => {
  const result = spawnSync("psql", [...psqlArgs, "-c", statement], { env: sqlEnv, encoding: "utf8" });
  assert.equal(result.status, 0, "Fixture SQL failed");
  return result.stdout.trim();
};

function uuid(value) {
  assert.ok(typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value), "Expected a fixture UUID");
  return `'${value}'::uuid`;
}

async function request(origin, path, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(55_000),
  });
  return { status: response.status, body: await response.json() };
}

async function signIn() {
  const login = await request(api, "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: process.env.SUPABASE_ANON_KEY },
    body: { email, password },
  });
  assert.equal(login.status, 200, "Synthetic student login");
  assert.ok(login.body.access_token, "Expected a synthetic student session");
  const headers = { authorization: `Bearer ${login.body.access_token}` };
  return (path, options) => request(portal, path, { ...options, headers });
}

const filters = {
  section: "verbal_reasoning", categoryIds: [], unansweredOnly: false, incorrectOnly: false,
  timeMode: "off", timeSpeedMultiplier: 1, customTimeMinutes: null,
  questionCount: 1, timePerQuestionSeconds: null, reviewTiming: "afterEachStem",
};

function deliver(client, session, options = {}) {
  return client("/api/ucat/practice-stems/next", {
    method: "POST", body: { input: filters, practiceSessionId: session.id, ...options },
  });
}

async function start(client, unlimited = false) {
  const sectionId = sql("select id from public.ucat_sections where section_number = 1");
  const result = await client("/api/ucat/practice-sessions", {
    method: "POST",
    body: {
      sectionKey: "verbal_reasoning",
      ucatSectionId: sectionId,
      unlimited,
      filtersSnapshot: filters,
    },
  });
  assert.equal(result.status, 200, "Start the seeded Practice session");
  const { id, stems } = result.body;
  const initial = unlimited ? await deliver(client, { id }) : null;
  if (initial) assert.ok(initial.status === 200 && initial.body.stem, "Deliver the first Unlimited Practice stem");
  const questions = (initial ? [initial.body.stem] : stems).flatMap((stem) => stem.questions);
  const [question] = questions;
  assert.ok(question && (unlimited || questions.length === 1), "The fixed control needs a single delivered question");
  const correct = question.options.find((option) => option.answerKeyValue === "correct" || option.isAnswer);
  assert.ok(correct, "The seeded question must have a correct answer");
  return { id, questionId: question.id, correctId: correct.id, initialQuestionCount: questions.length };
}

const practicePath = (session) => `/api/ucat/practice-sessions/${session.id}`;

function answer(session, correct) {
  const answerSnapshot = correct ? {
    type: "ucat_response_v1", questionId: session.questionId, answerScheme: "single_choice",
    response: { kind: "single_select", selectedOptionId: session.correctId },
  } : null;
  return { questionId: session.questionId, answerSnapshot };
}

function complete(client, session, correct) {
  return client(practicePath(session), {
    method: "PATCH",
    body: { complete: true, answers: [answer(session, correct)] },
  });
}

async function progress(client, session) {
  const result = await client(`/api/ucat/progress/practice-sessions/${session.id}`);
  assert.equal(result.status, 200, "Authenticated Progress readback");
  const question = result.body.questionAttempts.find((attempt) => attempt.questionId === session.questionId);
  assert.ok(question, "Progress contains the delivered question");
  return {
    score: result.body.scorePoints,
    questionScore: question.score,
    selectedCorrectAnswer: question.selectedOptionId === session.correctId,
    selectedAnswerMissing: question.selectedOptionId == null,
    completedAt: result.body.completedAt,
  };
}

async function waitForBlockedTransactions(pid, count) {
  for (let attempt = 0; attempt < 130; attempt += 1) {
    const actual = Number(sql(`
      with recursive blocked(pid) as (
        select ${pid}::int
        union
        select activity.pid from pg_stat_activity activity
        join blocked on blocked.pid = any(pg_blocking_pids(activity.pid))
      ) select count(*) - 1 from blocked`));
    if (actual === count) return;
    await sleep(200);
  }
  assert.fail(`Expected ${count} route transactions queued for the same parent`);
}

async function overlap(session, first, second, beforeRelease) {
  const lock = spawn("psql", psqlArgs, { env: sqlEnv, stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(lock, "close");
  const output = createInterface({ input: lock.stdout });
  const jobs = [];
  lock.stdin.on("error", () => { /* The awaited exit reports a lost fixture lock. */ });
  try {
    lock.stdin.write(`begin; set local idle_in_transaction_session_timeout = '50s';\n` +
      `select id is not null from public.student_practice_sessions where id = ${uuid(session.id)} for no key update;\n` +
      "select pg_backend_pid();\n");
    const lines = output[Symbol.asyncIterator]();
    assert.equal((await lines.next()).value, "t", "Locked the synthetic parent session");
    const pid = Number((await lines.next()).value);
    assert.ok(Number.isInteger(pid) && pid > 0, "Owned lock PID");
    jobs.push(first());
    jobs[0].catch(() => {});
    await waitForBlockedTransactions(pid, 1);
    jobs.push(second());
    jobs[1].catch(() => {});
    await waitForBlockedTransactions(pid, 2);
    beforeRelease?.();
  } finally {
    lock.stdin.end("rollback;\n");
    assert.equal((await closed)[0], 0, "Released the synthetic parent lock");
    await Promise.allSettled(jobs);
  }
  return Promise.all(jobs);
}

function persisted(session) {
  return JSON.parse(sql(`
    select jsonb_build_object(
      'completedAt', session.completed_at, 'discarded', session.discarded_at is not null,
      'expired', session.expired_at is not null, 'score', session.score_points,
      'hasEngine', session.engine_snapshot is not null, 'submitted', attempt.is_submitted,
      'answerPresent', attempt.answer_snapshot is not null, 'questionScore', attempt.score,
      'timeMilliseconds', attempt.time_spent_milliseconds, 'flagged', attempt.is_flagged
    )
    from public.student_practice_sessions session
    left join public.student_question_attempts attempt
      on attempt.student_practice_session_id = session.id and attempt.question_id = ${uuid(session.questionId)}
    where session.id = ${uuid(session.id)}`));
}

function assertProgress(result, correct) {
  const score = correct ? 1 : 0;
  assert.ok(result.completedAt && result.score === score && result.questionScore === score &&
    result.selectedCorrectAnswer === correct && result.selectedAnswerMissing === !correct,
  "The winner's session score and persisted question answer must agree");
}

function saveAnswer(client, session, correct, batch) {
  const context = { studentPracticeSessionId: session.id, studentQuestionSetAttemptId: null };
  const attempt = answer(session, correct);
  return batch
    ? client("/api/ucat/question-attempts/batch", {
        method: "POST", body: { ...context, attempts: [attempt] },
      })
    : client("/api/ucat/question-attempts", {
        method: "POST", body: { ...context, ...attempt },
      });
}

function sync(client, session, active) {
  return client("/api/ucat/exam-attempts/sync", {
    method: "PATCH",
    body: {
      kind: "practice", attemptId: session.id,
      engineSnapshot: {
        phase: "question", instructionsIndex: 0, currentIndex: 0,
        visitedQuestionIds: [session.questionId], flaggedIds: [], selectedAnswers: {},
        placementSnapshots: {}, reviewFilter: null, reviewFilterIndex: 0,
        reviewFilterIndicesSnapshot: null, viewingQuestionIndex: null,
      },
      questionActiveTiming: active ? {
        questionId: session.questionId, wasTimed: false, mode: "question_stem",
      } : null,
    },
  });
}

function discard(client, session) {
  return client("/api/ucat/exam-attempts/discard", {
    method: "POST",
    body: { kind: "practice", attemptId: session.id },
  });
}

const [first, second] = await Promise.all([signIn(), signIn()]);
const control = await start(first);
assert.equal((await complete(first, control, true)).status, 200, "Sequential completion");
const sequential = await progress(first, control);
assert.ok(sequential.completedAt && sequential.score === 1 && sequential.questionScore === 1 &&
  sequential.selectedCorrectAnswer, "Sequential control retains the correct answer and score");

async function confirmOpposingCompletions(correctFirst) {
  const session = await start(first);
  let beforeRelease;
  const [winner, loser] = await overlap(session,
    () => complete(first, session, correctFirst), () => complete(second, session, !correctFirst),
    () => { beforeRelease = persisted(session); });
  const { completedAt, ...result } = await progress(second, session);
  console.log(JSON.stringify({
    blockedConcurrentCompletionUpdates: 2,
    control: { score: sequential.score, selectedAnswerRetained: sequential.selectedCorrectAnswer },
    responses: [winner, loser].map((response) => ({
      status: response.status, alreadyCompleted: response.body.alreadyCompleted === true,
    })),
    result,
  }));
  assert.ok(winner.status === 200 && !winner.body.alreadyCompleted && loser.status === 200 && loser.body.alreadyCompleted,
    "The first completion wins and the second returns idempotent success");
  assertProgress({ completedAt, ...result }, correctFirst);
  assert.ok(!beforeRelease.completedAt && !beforeRelease.answerPresent && beforeRelease.submitted === null,
    "Another database reader cannot see an uncommitted final answer batch");
  const retry = await complete(second, session, !correctFirst);
  assert.ok(retry.status === 200 && retry.body.alreadyCompleted, "Retry is idempotent");
  const retried = await progress(second, session);
  assertProgress(retried, correctFirst);
  assert.ok(retried.completedAt === completedAt, "Retry preserves the original completion timestamp");
  assert.equal(sql("select count(*) from dev_690_fixture.completion_timestamps"), "1",
    "The concurrent loser and retry leave the one winning terminal timestamp write untouched");
  sql("truncate dev_690_fixture.completion_timestamps");
}

sql(`create schema dev_690_fixture;
  grant usage on schema dev_690_fixture to service_role;
  create table dev_690_fixture.completion_timestamps (changed boolean not null);
  grant insert on dev_690_fixture.completion_timestamps to service_role;
  create function dev_690_fixture.audit_completion() returns trigger language plpgsql
  set search_path = '' as $$
  begin insert into dev_690_fixture.completion_timestamps values (true); return new; end $$;
  create trigger dev_690_audit_completion after update of completed_at on public.student_practice_sessions
  for each row when (new.completed_at is distinct from old.completed_at)
  execute function dev_690_fixture.audit_completion()`);
try {
  await confirmOpposingCompletions(true);
  await confirmOpposingCompletions(false);
} finally {
  sql(`drop trigger dev_690_audit_completion on public.student_practice_sessions;
    drop function dev_690_fixture.audit_completion();
    drop table dev_690_fixture.completion_timestamps;
    drop schema dev_690_fixture`);
}

for (const completeFirst of [true, false]) {
  const session = await start(first);
  assert.equal((await sync(second, session, true)).status, 200, "Start ordinary question timing");
  sql(`update public.student_practice_sessions
    set engine_snapshot = jsonb_set(engine_snapshot, '{state,activeQuestionTiming,startedAt}',
      to_jsonb(clock_timestamp() - interval '3 seconds')) where id = ${uuid(session.id)}`);
  const finish = () => complete(first, session, true);
  const syncTiming = () => sync(second, session, false);
  const results = await overlap(session, ...(completeFirst ? [finish, syncTiming] : [syncTiming, finish]));
  assert.ok(results.every(({ status }) => status === 200), "Completion and timing sync retain success responses");
  const result = persisted(session);
  assert.ok(!result.hasEngine && (completeFirst ? result.timeMilliseconds === 0 : result.timeMilliseconds >= 3000),
    "Only timing synced before completion can affect the terminal result");
  assertProgress(await progress(second, session), true);
}

for (const terminal of ["discarded", "expired"]) {
  for (const completeFirst of [true, false]) {
    const session = await start(first);
    const saved = await saveAnswer(second, session, true, false);
    assert.ok(saved.status === 200 && typeof saved.body.id === "string", "Single answer save returns its attempt ID");
    if (terminal === "expired") {
      sql(`update public.student_practice_sessions set last_activity_at = now() - interval '8 days'
        where id = ${uuid(session.id)}`);
    }
    const finish = () => complete(first, session, false);
    const end = terminal === "discarded"
      ? () => discard(second, session)
      : () => second("/api/ucat/notifications");
    const ordered = await overlap(session, ...(completeFirst ? [finish, end] : [end, finish]));
    const [finishResponse, endResponse] = completeFirst ? ordered : ordered.toReversed();
    assert.equal(endResponse.status, 200, "The end operation retains its authenticated response");
    if (terminal === "discarded") {
      assert.equal(endResponse.body.discarded, !completeFirst, "Discard reports whether it won");
    }
    const result = persisted(session);
    if (completeFirst) {
      assert.ok(finishResponse.status === 200 && !result[terminal], "An already completed session remains completed");
      assertProgress(await progress(first, session), false);
    } else {
      assert.ok(finishResponse.status === 410 && finishResponse.body.code === "PRACTICE_SESSION_ENDED" &&
        result[terminal] && !result.completedAt && result.score === null && result.answerPresent && !result.submitted,
      "An ended session cannot be resurrected or have its audit answer overwritten");
      const review = await first(`/api/ucat/progress/practice-sessions/${session.id}`);
      assert.ok(review.status === 200 && review.body.completedAt === null && review.body.scorePoints === null,
        "Progress detail does not present the ended attempt as scored or completed");
    }
  }
}

for (const terminal of ["discarded", "expired"]) {
  for (const syncFirst of [true, false]) {
    const session = await start(first);
    assert.equal((await sync(second, session, true)).status, 200, "Open a real timing interval before the race");
    sql(`update public.student_practice_sessions
      set last_activity_at = now() - interval '8 days',
        engine_snapshot = jsonb_set(engine_snapshot, '{state,activeQuestionTiming,startedAt}',
          to_jsonb(clock_timestamp() - interval '3 seconds'))
      where id = ${uuid(session.id)}`);
    const syncTiming = () => sync(second, session, false);
    const end = terminal === "discarded" ? () => discard(first, session) : () => first("/api/ucat/notifications");
    const ordered = await overlap(session, ...(syncFirst ? [syncTiming, end] : [end, syncTiming]));
    const [syncResponse, endResponse] = syncFirst ? ordered : ordered.toReversed();
    assert.equal(endResponse.status, 200, "The lifecycle route retains its response when racing sync");
    assert.equal(syncResponse.status, syncFirst ? 200 : 410, "An ended session cannot accept a timing sync");
    const result = persisted(session);
    const ended = !syncFirst || terminal === "discarded";
    assert.ok(result[terminal] === ended && (syncFirst ? result.timeMilliseconds >= 3000 : result.timeMilliseconds === 0) &&
      result.score === null && !result.submitted && !result.completedAt,
    "Only a sync that wins records time, and activity before expiry keeps the session active without scoring");
    if (!ended) assert.ok((await discard(first, session)).body.discarded, "Release the revived active fixture");
  }
}

for (const batch of [false, true]) {
  for (const completeFirst of [true, false]) {
    const session = await start(first);
    const finish = () => complete(first, session, true);
    const save = () => saveAnswer(second, session, false, batch);
    const ordered = await overlap(session, ...(completeFirst ? [finish, save] : [save, finish]));
    const [finishResponse, saveResponse] = completeFirst ? ordered : ordered.toReversed();
    assert.equal(finishResponse.status, 200, "Completion succeeds over a concurrent answer save");
    assert.equal(saveResponse.status, completeFirst ? 410 : 200, "Answer saves only win while the session is active");
    assertProgress(await progress(second, session), true);
  }
}

const rollback = await start(first);
assert.equal((await saveAnswer(second, rollback, false, true)).status, 200, "Seed a saved answer before finalization");
const before = persisted(rollback);
sql(`create function public.dev_690_reject_completion() returns trigger language plpgsql as $$
  begin raise exception 'synthetic completion failure'; end $$;
  create trigger dev_690_reject_completion before update of completed_at on public.student_practice_sessions
  for each row when (new.id = ${uuid(rollback.id)}) execute function public.dev_690_reject_completion()`);
try {
  assert.equal((await complete(first, rollback, true)).status, 500, "The injected finalization failure reaches the route");
  const after = persisted(rollback);
  assert.ok(JSON.stringify(after) === JSON.stringify(before), "The failed finalization rolls back the written batch and score");
} finally {
  sql(`drop trigger dev_690_reject_completion on public.student_practice_sessions;
    drop function public.dev_690_reject_completion()`);
}
assert.equal((await complete(first, rollback, true)).status, 200, "A clean retry after rollback succeeds");
assertProgress(await progress(second, rollback), true);

for (const completeFirst of [true, false]) {
  const session = await start(first, true);
  const preview = await deliver(second, session, { preview: true });
  assert.ok(preview.status === 200 && preview.body.stem, "Prefetch a second Unlimited Practice stem");
  const finish = () => complete(first, session, true);
  const nextStem = () => deliver(second, session, { deliverStemId: preview.body.stem.id });
  const ordered = await overlap(session, ...(completeFirst ? [finish, nextStem] : [nextStem, finish]));
  const [finishResponse, deliveryResponse] = completeFirst ? ordered : ordered.toReversed();
  assert.equal(finishResponse.status, 200, "Unlimited Practice completion succeeds");
  const review = await first(`/api/ucat/progress/practice-sessions/${session.id}`);
  const count = session.initialQuestionCount + (completeFirst ? 0 : preview.body.stem.questions.length);
  assert.ok(review.status === 200 && review.body.questionCount === count && review.body.totalPoints === count &&
    review.body.questionAttempts.length === count && review.body.scorePoints === 1,
  "Completed Unlimited Practice scores the exact stems delivered before finalization");
  assert.equal(deliveryResponse.status, completeFirst ? 409 : 200, "A pending delivery cannot write after completion");
}

const historical = await start(first);
const originalSave = await saveAnswer(first, historical, true, false);
assert.equal(originalSave.status, 200, "Save a delivered option before a catalogue change");
sql(`update public.question_answer_options set deleted_at = now() where id = ${uuid(historical.correctId)}`);
try {
  const repeatedSave = await saveAnswer(first, historical, true, false);
  assert.ok(repeatedSave.status === 200 && repeatedSave.body.id === originalSave.body.id,
    "Existing single answers still save against a delivered option after its catalogue removal");
} finally {
  sql(`update public.question_answer_options set deleted_at = null where id = ${uuid(historical.correctId)}`);
}
sql(`update public.ucat_questions set answer_scheme = 'situational_judgement_rating'
  where id = ${uuid(historical.questionId)}`);
try {
  const flag = await first("/api/ucat/question-attempts", {
    method: "POST",
    body: {
      studentPracticeSessionId: historical.id, studentQuestionSetAttemptId: null,
      questionId: historical.questionId, isFlagged: true,
    },
  });
  assert.ok(flag.status === 200 && flag.body.id === originalSave.body.id && persisted(historical).flagged,
    "A metadata-only save does not revalidate the stored response after a catalogue scheme change");
} finally {
  sql(`update public.ucat_questions set answer_scheme = 'single_choice' where id = ${uuid(historical.questionId)}`);
}
assert.ok((await discard(first, historical)).body.discarded, "Release the historical fixture");

assert.equal(sql(`select has_function_privilege('service_role',
  'public.persist_ucat_practice_answers(uuid,uuid,jsonb,numeric,numeric,bigint,boolean)', 'EXECUTE')
  and not has_function_privilege('authenticated',
  'public.persist_ucat_practice_answers(uuid,uuid,jsonb,numeric,numeric,bigint,boolean)', 'EXECUTE')
  and not has_function_privilege('anon',
  'public.persist_ucat_practice_answers(uuid,uuid,jsonb,numeric,numeric,bigint,boolean)', 'EXECUTE')`), "t",
"Only the trusted server role can execute the Practice persistence RPC");
console.log("Verified one terminal timestamp write, both sync/save/discard/expiry/delivery orders, rollback, historical answers and RPC grants.");
