"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UcatExamActionButton, UcatExamShell } from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import { LiveCalculator } from "./live-calculator";
import { LiveQuestionNavigator } from "./live-question-navigator";
import { QuestionContent } from "@/features/question-engine/components/question-content";
import { extractTextFromRichJson, type JsonLike } from "@/features/question-engine/model/rich-text";
import type { PlacementSnapshot, QuestionItem } from "@/features/question-engine/model/types";

export type Answer = { kind: "single_select"; selectedOptionId: string | null } | { kind: "placement"; placements: PlacementSnapshot };
export type LiveSetAttempt = { id: string; started_at: string; deadline_at: string | null; completed_at: string | null; interrupted_at?: string | null; score_points: number | null; total_points: number | null; current_question_id: string | null; responses: Record<string, Answer> };
export type Stem = { id: string; stem_text: JsonLike; section_name: string; display_columns: number | null; questions: { id: string; index: number; question_text: JsonLike; response_type: QuestionItem["responseType"]; answer_scheme: QuestionItem["answerScheme"]; answer_options: { id: string; index: number; answer_text: JsonLike }[] }[] };

function rich(value: JsonLike): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function liveQuestions(stems: Stem[], setId: string): QuestionItem[] {
  return stems.flatMap((stem) => stem.questions.map((question) => ({
    id: question.id, index: question.index, questionSetId: setId, stemId: stem.id, sectionName: stem.section_name,
    sectionDisplayColumns: stem.display_columns === 2 ? 2 : 1, stemText: extractTextFromRichJson(stem.stem_text), stemJson: rich(stem.stem_text),
    questionText: extractTextFromRichJson(question.question_text), questionJson: rich(question.question_text), responseType: question.response_type, answerScheme: question.answer_scheme,
    options: question.answer_options.map((option) => ({ id: option.id, index: option.index, text: extractTextFromRichJson(option.answer_text), textJson: rich(option.answer_text) })),
  })));
}
async function request(sessionId: string, action: string, body?: object, blockId?: string, moduleBlockId?: string): Promise<unknown> {
  const suffix = blockId ? `?${new URLSearchParams({ blockId, ...(moduleBlockId ? { moduleBlockId } : {}) })}` : "";
  const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}${suffix}`, {
    method: body ? "POST" : "GET", cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data: unknown = await response.json();
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data && typeof data.error === "string" ? data.error : "Could not access this block.");
  return data;
}

export function StudentLiveSet({ sessionId, blockId, setId, initialAttempt, kind = "set", moduleBlockId }: { sessionId: string; blockId: string; setId: string; initialAttempt: LiveSetAttempt | null; kind?: "set" | "questions"; moduleBlockId?: string }) {
  const queryClient = useQueryClient();
  const direct = kind === "questions";
  const action = (name: string) => moduleBlockId ? `module-${name}` : name;
  const occurrence = moduleBlockId ? { blockId, moduleBlockId } : { blockId };
  const [attempt, setAttempt] = useState<LiveSetAttempt | null>(initialAttempt);
  const autoFinishAttempt = useRef<string | null>(null);
  const [index, setIndex] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const restored = useQuery({ queryKey: ["ucat", "live-module-question-state", sessionId, blockId, moduleBlockId], queryFn: () => request(sessionId, "module-question-state", undefined, blockId, moduleBlockId) as Promise<LiveSetAttempt | null>, enabled: Boolean(moduleBlockId), retry: false });
  useEffect(() => { if (restored.isFetchedAfterMount && restored.data) setAttempt((current) => current ?? restored.data); }, [restored.data, restored.isFetchedAfterMount]);
  useEffect(() => {
    if (!initialAttempt) return;
    setAttempt((current) => !current || (initialAttempt.completed_at && !current.completed_at) || (initialAttempt.interrupted_at && !current.interrupted_at) || (initialAttempt.score_points !== null && current.score_points === null) ? initialAttempt : current);
  }, [initialAttempt]);
  const start = useMutation({ mutationFn: () => request(sessionId, direct ? action("start-questions") : "start-set", occurrence) as Promise<LiveSetAttempt>, onSuccess: setAttempt });
  const content = useQuery({ queryKey: ["ucat", "live-set", sessionId, blockId, moduleBlockId], queryFn: () => request(sessionId, direct ? action("questions-content") : "set-content", undefined, blockId, moduleBlockId) as Promise<Stem[]>, enabled: attempt !== null, retry: false });
  const questions = useMemo(() => liveQuestions(content.data ?? [], setId), [content.data, setId]);
  useEffect(() => { if (!attempt?.current_question_id || questions.length === 0) return; const saved = questions.findIndex((question) => question.id === attempt.current_question_id); if (saved >= 0) setIndex(saved); }, [questions, attempt?.current_question_id]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const save = useMutation({
    mutationFn: ({ questionId, answer }: { questionId: string; answer: Answer }) => request(sessionId, direct ? action("save-question-response") : answer.kind === "single_select" ? "save-choice" : "save-placement", direct ? { ...occurrence, questionId, response: answer } : answer.kind === "single_select" ? { blockId, questionId, optionId: answer.selectedOptionId } : { blockId, questionId, placements: answer.placements }) as Promise<LiveSetAttempt>,
    onMutate: ({ questionId, answer }) => {
      const previous = attempt;
      setAttempt((current) => current ? { ...current, current_question_id: questionId, responses: { ...current.responses, [questionId]: answer } } : current);
      return { previous };
    },
    onError: (_error, _variables, context) => { if (context?.previous) setAttempt(context.previous); },
    onSuccess: setAttempt,
  });
  const move = useMutation({ mutationFn: (questionId: string) => request(sessionId, direct ? action("move-direct-question") : "move-question", { ...occurrence, questionId }) as Promise<LiveSetAttempt>, onSuccess: setAttempt });
  const finish = useMutation({ mutationFn: () => request(sessionId, direct ? action("finish-questions") : "finish-set", occurrence) as Promise<LiveSetAttempt>, onSuccess: (value) => { setAttempt(value); if (moduleBlockId && value.completed_at) void queryClient.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId, "module", blockId] }); } });
  const remaining = attempt?.deadline_at ? Math.max(0, Math.ceil((new Date(attempt.deadline_at).getTime() - clock) / 1000)) : null;
  const expired = remaining === 0;
  useEffect(() => {
    if (attempt && autoFinishAttempt.current !== attempt.id && !attempt.interrupted_at && ((!attempt.completed_at && expired) || (attempt.completed_at && attempt.score_points === null)) && !save.isPending && !move.isPending && !finish.isPending && !finish.isError) {
      autoFinishAttempt.current = attempt.id;
      finish.mutate();
    }
  }, [attempt, expired, save.isPending, move.isPending, finish]);
  if (moduleBlockId && (!restored.isFetchedAfterMount || (!attempt && restored.data))) return <p role="status">Loading lesson question…</p>;
  if (moduleBlockId && restored.isError) return <p role="alert">{restored.error.message}</p>;
  if (!attempt) return <div className="space-y-3"><p>{direct ? "Start these questions when you are ready." : "Start this set when you are ready. Your timer starts independently."}</p><Button onClick={() => start.mutate()} disabled={start.isPending}>{direct ? "Start questions" : "Start set"}</Button>{start.isError ? <p role="alert">{start.error.message}</p> : null}</div>;
  if (attempt.interrupted_at) return <section className="space-y-3"><h2 className="text-xl font-semibold">Set interrupted</h2><p>Your partial work is saved for Session review after the session ends.</p><p>Wait for tutor to advance session.</p></section>;
  if (attempt.completed_at && attempt.score_points !== null && attempt.total_points !== null) return <section className="space-y-3"><h2 className="text-xl font-semibold">{direct ? "Questions complete" : "Set complete"}</h2><p>Score: {attempt.score_points} / {attempt.total_points}</p>{!moduleBlockId ? <p>Wait for your tutor to advance the session.</p> : null}</section>;
  if (content.isLoading) return <p role="status">Loading questions…</p>;
  if (content.isError) return <p role="alert">{content.error.message}</p>;
  const question = questions[index];
  if (!question) return <p role="alert">This block has no available questions.</p>;
  const response = attempt.responses[question.id];
  const timer = remaining === null ? "Untimed" : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const readOnly = expired || save.isPending || move.isPending || finish.isPending || Boolean(attempt.completed_at);
  return <div className="space-y-3">{save.isError ? <p role="alert">{save.error.message}</p> : null}{move.isError ? <p role="alert">{move.error.message}</p> : null}{finish.isError ? <div role="alert"><p>{finish.error.message}</p><Button type="button" onClick={() => finish.mutate()} disabled={finish.isPending}>Try finishing again</Button></div> : null}{expired || finish.isPending ? <p role="status">{finish.isPending ? (direct ? "Finishing questions…" : "Finishing set…") : "The set timer has expired."}</p> : null}<div className="h-[65vh] min-h-[28rem]"><UcatExamShell toolLeft={!direct ? <LiveCalculator key={question.id} /> : undefined} toolRight={<LiveQuestionNavigator questions={questions} currentIndex={index} responses={attempt.responses} disabled={readOnly} onNavigate={(id) => move.mutate(id)} />} sectionTitle={question.sectionName} sectionTitleRight={`Question ${index + 1} of ${questions.length} · ${timer}`} footerLeft={<UcatExamActionButton disabled={readOnly || index === 0} onClick={() => move.mutate(questions[index - 1].id)}>Previous</UcatExamActionButton>} footerRight={index === questions.length - 1 ? <UcatExamActionButton disabled={readOnly} onClick={() => finish.mutate()}>{direct ? "Finish questions" : "Finish set"}</UcatExamActionButton> : <UcatExamActionButton disabled={readOnly} onClick={() => move.mutate(questions[index + 1].id)}>Next</UcatExamActionButton>}><QuestionContent question={question} readOnly={readOnly} selectedOptionId={response?.kind === "single_select" ? response.selectedOptionId ?? undefined : undefined} placementSnapshot={response?.kind === "placement" ? response.placements : {}} onSelectOption={(optionId) => save.mutate({ questionId: question.id, answer: { kind: "single_select", selectedOptionId: optionId } })} onChangePlacementSnapshot={(placements) => save.mutate({ questionId: question.id, answer: { kind: "placement", placements } })} /></UcatExamShell></div></div>;
}
