import { Badge, Card, CardContent } from "@altitutor/ui";
import { notFound } from "next/navigation";
import { z } from "zod";
import { UcatPageHeader } from "@/features/layout";
import { extractTextFromRichJson, type JsonLike } from "@/features/question-engine/model/rich-text";
import { StudentSessionSetReview } from "@/features/sessions/components/student-session-set-review";
import { getSupabaseServerClient } from "@/lib/supabase/server";

type PartialAttempt = {
  source: "set" | "practice" | "mock";
  live_session_id: string;
  block_id: string;
  module_block_id: string | null;
  resource_name: JsonLike;
  answered_count: number;
  question_count: number;
  review_available: boolean;
};

type PartialAttemptReader = {
  from: (name: "vstudent_ucat_partial_session_attempts") => {
    select: (columns: string) => {
      eq: (column: "id", id: string) => {
        maybeSingle: () => Promise<{
          data: PartialAttempt | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
};

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  const supabase = await getSupabaseServerClient() as unknown as PartialAttemptReader;
  const { data: attempt, error } = await supabase
    .from("vstudent_ucat_partial_session_attempts")
    .select("source, live_session_id, block_id, module_block_id, resource_name, answered_count, question_count, review_available")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!attempt?.review_available) notFound();

  const name = extractTextFromRichJson(attempt.resource_name);
  const kind = attempt.source === "practice" ? "questions" : attempt.source;

  return (
    <div className="space-y-6">
      <UcatPageHeader
        title={name || "Live session attempt"}
        description="Review the answers you saved before this session ended."
        backHref="/progress"
        backLabel="Back to Progress"
      />
      <Card>
        <CardContent className="space-y-3 p-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Session</Badge>
            <Badge variant="outline">Partial</Badge>
            <p className="text-sm text-muted-foreground">
              {attempt.answered_count} of {attempt.question_count} answered
            </p>
          </div>
          <StudentSessionSetReview
            sessionId={attempt.live_session_id}
            blockId={attempt.block_id}
            moduleBlockId={attempt.module_block_id ?? undefined}
            kind={kind}
          />
        </CardContent>
      </Card>
    </div>
  );
}
