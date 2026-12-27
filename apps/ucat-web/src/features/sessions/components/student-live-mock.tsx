"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { UcatExamActionButton, UcatExamShell } from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import { QuestionContent } from "@/features/question-engine/components/question-content";
import { RichContentBlock } from "@/features/question-engine/components/rich-content-block";
import { extractTextFromRichJson, type JsonLike } from "@/features/question-engine/model/rich-text";
import { liveQuestions, type Answer, type Stem } from "./student-live-set";
import { LiveCalculator } from "./live-calculator";
import { LiveQuestionNavigator } from "./live-question-navigator";

type Segment = { type: "instructions"; content: JsonLike; duration_seconds: number | null } | { type: "questions"; set_id: string; title: string; duration_seconds: number | null };
type MockAttempt = { id: string; completed_at: string | null; interrupted_at?: string | null; current_segment: number; segment_deadline_at: string | null; current_question_id: string | null; responses: Record<string, Record<string, Answer>>; segments: Segment[] };
type MockScore = { score: number; total: number };

async function request(sessionId: string, action: string, blockId: string, body?: object, segment?: number): Promise<unknown> {
  const query = body ? "" : `?${new URLSearchParams({ blockId, ...(segment === undefined ? {} : { segment: String(segment) }) })}`;
  const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}${query}`, {
    method: body ? "POST" : "GET", cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data: unknown = await response.json();
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data && typeof data.error === "string" ? data.error : "Could not access this mock.");
  return data;
}

export function StudentLiveMock({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const [attempt, setAttempt] = useState<MockAttempt | null>(null);
  const [index, setIndex] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const state = useQuery({ queryKey: ["ucat", "live-mock-state", sessionId, blockId], queryFn: () => request(sessionId, "mock-state", blockId) as Promise<MockAttempt | null>, retry: false });
  useEffect(() => { if (state.isFetchedAfterMount) setAttempt(state.data ?? null); }, [state.data, state.isFetchedAfterMount]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const start = useMutation({ mutationFn: () => request(sessionId, "start-mock", blockId, { blockId }) as Promise<MockAttempt>, onSuccess: setAttempt });
  const transition = useMutation({ mutationFn: ({ segment, advance }: { segment: number | null; advance: boolean }) => request(sessionId, "mock-transition", blockId, { blockId, expectedSegment: segment, advance }) as Promise<MockAttempt>, onSuccess: (next) => { setIndex(0); setAttempt(next); } });
  const save = useMutation({
    mutationFn: ({ questionId, response }: { questionId: string; response: Answer | null }) => request(sessionId, "mock-response", blockId, { blockId, segment: attempt?.current_segment, questionId, response }) as Promise<MockAttempt>,
    onMutate: ({ questionId, response }) => {
      const previous = attempt;
      setAttempt((current) => {
        const active = current?.segments[current.current_segment];
        if (!current || !response || active?.type !== "questions") return current;
        return { ...current, current_question_id: questionId, responses: { ...current.responses, [active.set_id]: { ...current.responses[active.set_id], [questionId]: response } } };
      });
      return { previous };
    },
    onError: (_error, _variables, context) => { if (context?.previous) setAttempt(context.previous); },
    onSuccess: setAttempt,
  });
  const finish = useMutation({ mutationFn: () => request(sessionId, "mock-finish", blockId, { blockId }) as Promise<MockScore> });
  const segment = attempt?.segments[attempt.current_segment];
  const setId = segment?.type === "questions" ? segment.set_id : null;
  const content = useQuery({ queryKey: ["ucat", "live-mock-content", sessionId, blockId, attempt?.current_segment], queryFn: () => request(sessionId, "mock-content", blockId, undefined, attempt?.current_segment) as Promise<Stem[]>, enabled: Boolean(attempt && !attempt.completed_at && setId), retry: false });
  const questions = useMemo(() => liveQuestions(content.data ?? [], setId ?? ""), [content.data, setId]);
  useEffect(() => { if (!attempt?.current_question_id || !questions.length) return; const saved = questions.findIndex((question) => question.id === attempt.current_question_id); if (saved >= 0) setIndex(saved); }, [attempt?.current_question_id, questions]);
  const remaining = attempt?.segment_deadline_at ? Math.max(0, Math.ceil((new Date(attempt.segment_deadline_at).getTime() - clock) / 1000)) : null;
  const busy = start.isPending || transition.isPending || save.isPending || finish.isPending;
  useEffect(() => {
    if (attempt && !attempt.completed_at && !attempt.interrupted_at && remaining === 0 && !busy && !transition.isError) transition.mutate({ segment: null, advance: false });
  }, [attempt, remaining, busy, transition]);
  useEffect(() => {
    if (attempt?.completed_at && !finish.data && !finish.isPending && !finish.isError) finish.mutate();
  }, [attempt?.completed_at, finish]);
  if (!state.isFetchedAfterMount || state.isPending) return <p role="status">Loading mock…</p>;
  if (state.isError) return <p role="alert">{state.error.message}</p>;
  if (!attempt) return <div className="space-y-3"><p>Start this mock when you are ready. Each section has its own timer.</p><Button onClick={() => start.mutate()} disabled={busy}>Start mock</Button>{start.isError ? <p role="alert">{start.error.message}</p> : null}</div>;
  if (attempt.interrupted_at) return <section className="space-y-3"><h2 className="text-xl font-semibold">Mock interrupted</h2><p>Your partial work is saved for Session review after the session ends.</p><p>Wait for tutor to advance session.</p></section>;
  if (attempt.completed_at) return <section className="space-y-3"><h2 className="text-xl font-semibold">Mock complete</h2>{finish.isPending ? <p role="status">Scoring mock…</p> : finish.isError ? <div role="alert"><p>{finish.error.message}</p><Button onClick={() => finish.mutate()} disabled={busy}>Try scoring again</Button></div> : finish.data ? <p>Score: {finish.data.score} / {finish.data.total}</p> : null}<p>Wait for tutor to advance session.</p></section>;
  const timer = remaining === null ? "Untimed" : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const error = transition.error ?? save.error;
  if (segment?.type === "instructions") return <section className="space-y-4"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Instructions</h2><span>{timer}</span></div><RichContentBlock json={segment.content && typeof segment.content === "object" && !Array.isArray(segment.content) ? segment.content : null} plainText={extractTextFromRichJson(segment.content)} textTone="theme" /><Button disabled={busy || remaining === 0} onClick={() => transition.mutate({ segment: attempt.current_segment, advance: true })}>Continue</Button>{error ? <div role="alert"><p>{error.message}</p><Button variant="outline" onClick={() => transition.mutate({ segment: null, advance: false })} disabled={busy}>Refresh mock</Button></div> : null}</section>;
  if (content.isLoading) return <p role="status">Loading questions…</p>;
  if (content.isError) return <div role="alert"><p>{content.error.message}</p><Button variant="outline" disabled={busy} onClick={() => transition.mutate({ segment: null, advance: false })}>Refresh mock</Button></div>;
  const question = questions[index];
  if (!question || !setId) return <p role="alert">This mock section has no available questions.</p>;
  const responses = attempt.responses[setId] ?? {};
  const response = responses[question.id];
  const disabled = busy || remaining === 0;
  return <div className="space-y-3">{error ? <div role="alert"><p>{error.message}</p><Button variant="outline" disabled={busy} onClick={() => transition.mutate({ segment: null, advance: false })}>Refresh mock</Button></div> : null}<div className="h-[65vh] min-h-[28rem]"><UcatExamShell toolLeft={<LiveCalculator key={question.id} />} toolRight={<LiveQuestionNavigator questions={questions} currentIndex={index} responses={responses} disabled={disabled} onNavigate={(questionId) => save.mutate({ questionId, response: null })} />} sectionTitle={segment?.type === "questions" ? segment.title : question.sectionName} sectionTitleRight={`Question ${index + 1} of ${questions.length} · ${timer}`} footerLeft={<UcatExamActionButton disabled={disabled || index === 0} onClick={() => save.mutate({ questionId: questions[index - 1].id, response: null })}>Previous</UcatExamActionButton>} footerRight={index === questions.length - 1 ? <UcatExamActionButton disabled={disabled} onClick={() => transition.mutate({ segment: attempt.current_segment, advance: true })}>Next section</UcatExamActionButton> : <UcatExamActionButton disabled={disabled} onClick={() => save.mutate({ questionId: questions[index + 1].id, response: null })}>Next</UcatExamActionButton>}><QuestionContent question={question} readOnly={disabled} selectedOptionId={response?.kind === "single_select" ? response.selectedOptionId ?? undefined : undefined} placementSnapshot={response?.kind === "placement" ? response.placements : {}} onSelectOption={(optionId) => save.mutate({ questionId: question.id, response: { kind: "single_select", selectedOptionId: optionId } })} onChangePlacementSnapshot={(placements) => save.mutate({ questionId: question.id, response: { kind: "placement", placements } })} /></UcatExamShell></div></div>;
}
