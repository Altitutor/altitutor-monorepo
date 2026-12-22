import type { Database } from '@altitutor/shared';
import type { QueryData, SupabaseClient } from '@supabase/supabase-js';

type WithoutLiveSessionView<T extends readonly unknown[], Acc extends unknown[] = []> =
  T extends readonly [infer Head, ...infer Tail]
    ? WithoutLiveSessionView<Tail, Head extends { referencedRelation: 'vstudent_ucat_session_lifecycle' } ? Acc : [...Acc, Head]>
    : Acc;

type PublicSchema = Database['public'];
type FormResponses = PublicSchema['Tables']['form_responses'];

// The unrelated live-session view makes Supabase's relationship inference exceed TypeScript's depth limit.
// This schema is used only to infer form-response selections, never to construct a runtime client.
type FormResponseInferenceDatabase = Omit<Database, 'public'> & {
  public: Omit<PublicSchema, 'Tables'> & {
    Tables: Omit<PublicSchema['Tables'], 'form_responses'> & {
      form_responses: Omit<FormResponses, 'Relationships'> & {
        Relationships: WithoutLiveSessionView<FormResponses['Relationships']>;
      };
    };
  };
};

export function formResponseQuery<Q extends string>(client: SupabaseClient<FormResponseInferenceDatabase>, query: Q) {
  return client.from('form_responses').select(query);
}

export type FormResponseSelection<Q extends string> =
  Q extends `${string}vstudent_ucat_session_lifecycle${string}`
    ? never
    : QueryData<ReturnType<typeof formResponseQuery<Q>>>[number];
