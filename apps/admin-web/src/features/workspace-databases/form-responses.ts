import type { Json } from '@altitutor/shared';

export const formResponsesPageSize = 50;
export const formResponseKey = (formId: string) => ['workspace-form-responses', formId] as const;
export const formResponseChannel = (formId: string) => `workspace-form-responses:${formId}`;

export type FormResponseCursor = { id: string; submittedAt: string };
export type FormResponseRow = FormResponseCursor & {
  version: number | null;
  labels: Record<string, string>;
  cells: Record<string, string>;
};

export type FormResponseTable = {
  id: string;
  title: string;
  published: boolean;
  columns: { id: string; label: string }[];
  rows: FormResponseRow[];
  nextCursor: FormResponseCursor | null;
};

function record(value: Json): Record<string, Json | undefined> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function formResponseQuestionLabels(
  blocks: Json,
  snapshots: { question_id: string; question_label_snapshot: string }[],
): Record<string, string> {
  const labels = new Map<string, string>();
  if (Array.isArray(blocks)) {
    for (const block of blocks) {
      const { id, title, type } = record(block);
      if (typeof id === 'string' && typeof type === 'string' &&
        ['single_choice', 'multi_select', 'short_text', 'long_text', 'number'].includes(type)) {
        labels.set(id, typeof title === 'string' && title ? title : 'Untitled question');
      }
    }
  }
  for (const { question_id: id, question_label_snapshot: label } of snapshots) {
    if (!labels.has(id)) labels.set(id, label);
  }
  return Object.fromEntries(labels);
}

function display(value: Json | undefined): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((item) => {
    const label = record(item).label;
    return typeof label === 'string' ? label : typeof item === 'string' ? item : '';
  }).filter(Boolean).join(', ');
  return '';
}

export function formResponseValues(raw: Json, snapshots: {
  question_id: string;
  choice_value: string | null;
  choice_values: Json;
  choice_label_snapshot: string | null;
}[]): Record<string, string> {
  const canonical = record(record(raw).answers ?? {});
  const byQuestion = new Map(snapshots.map((entry) => [entry.question_id, entry]));
  return Object.fromEntries(Object.entries(canonical).map(([questionId, value]) => {
    const normalized = byQuestion.get(questionId);
    if (normalized && typeof value === 'string' && normalized.choice_value === value && normalized.choice_label_snapshot) {
      return [questionId, normalized.choice_label_snapshot];
    }
    if (normalized && Array.isArray(value) && Array.isArray(normalized.choice_values)) {
      const choices = new Map(normalized.choice_values.map((choice) => {
        const { value, label } = record(choice);
        return [value, label] as const;
      }));
      return [questionId, value.map((choice) => display(choices.get(choice) ?? choice)).filter(Boolean).join(', ')];
    }
    return [questionId, display(value)];
  }));
}
