import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { collectPages } from "@/lib/supabase/collect-pages";
import type { Database } from "@altitutor/shared";

type StudentSessionRow =
  Database["public"]["Views"]["vstudent_operational_sessions"]["Row"];
type StudentSessionResourceRow =
  Database["public"]["Views"]["vstudent_ucat_sessions_resources"]["Row"];

export type StudentLiveSessionState = {
  session_id: string;
  started_at: string | null;
  ended_at: string | null;
};

export type StudentUcatSession = StudentSessionRow & {
  session_id: string;
  subject_name: string;
};

export type StudentUcatSessionResource =
  | {
      id: string;
      type: "set";
      question_set_id: string;
    }
  | {
      id: string;
      type: "mock";
      ucat_mock_id: string;
    }
  | {
      id: string;
      type: "stem";
      question_stem_id: string;
    }
  | {
      id: string;
      type: "lesson";
      ucat_learning_module_id: string;
    };

type SupabaseClient = ReturnType<typeof getSupabaseBrowserClient>;

function getClient(): SupabaseClient {
  return getSupabaseBrowserClient();
}

export async function getStudentLegacySessionIds(): Promise<string[]> {
  const client = getClient();
  const rows = await collectPages((from, to) => client
    .from("vstudent_ucat_live_legacy_session_archive")
    .select("session_id")
    .order("session_id")
    .range(from, to));
  return rows.flatMap((row) => row.session_id ? [row.session_id] : []);
}

/** Adelaide calendar day of `startAtIso` vs “today” in Adelaide (ordering + labels). */
export function getUcatSessionAdelaideDayStatus(
  startAtIso: string | null | undefined,
): "past" | "today" | "future" {
  if (!startAtIso) return "future";

  const adelaideTz = "Australia/Adelaide";
  const now = new Date();

  const todayParts = new Intl.DateTimeFormat("en-AU", {
    timeZone: adelaideTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(now)
    .reduce<Record<string, string>>((acc, part) => {
      if (part.type !== "literal") acc[part.type] = part.value;
      return acc;
    }, {});

  const startParts = new Intl.DateTimeFormat("en-AU", {
    timeZone: adelaideTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(new Date(startAtIso))
    .reduce<Record<string, string>>((acc, part) => {
      if (part.type !== "literal") acc[part.type] = part.value;
      return acc;
    }, {});

  const todayKey = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  const startKey = `${startParts.year}-${startParts.month}-${startParts.day}`;

  if (startKey === todayKey) return "today";
  if (startKey < todayKey) return "past";
  return "future";
}

export async function getStudentUcatSessions(): Promise<StudentUcatSession[]> {
  const client = getClient();
  const rows = await collectPages((from, to) => client
    .from("vstudent_operational_sessions")
    .select("*")
    .eq("subject_name", "UCAT")
    .order("start_at", { nullsFirst: true })
    .order("session_id")
    .range(from, to));
  return rows.filter((session): session is StudentUcatSession => !!session.session_id && session.subject_name === "UCAT");
}

export async function getStudentSessionLifecycle(): Promise<StudentLiveSessionState[]> {
  const client = getClient();
  const rows = await collectPages((from, to) => client
    .from("vstudent_ucat_session_lifecycle")
    .select("session_id, started_at, ended_at")
    .order("session_id")
    .range(from, to));
  return rows.filter((state): state is StudentLiveSessionState => !!state.session_id);
}

export async function getStudentUcatSessionResources(
  sessionId: string,
): Promise<StudentUcatSessionResource[]> {
  const supabase = getClient();

  const { data, error } = await supabase
    .from("vstudent_ucat_sessions_resources")
    .select(
      "id, session_id, question_set_id, ucat_mock_id, question_stem_id, ucat_learning_module_id, index",
    )
    .eq("session_id", sessionId)
    .order("index", { ascending: true });

  if (error) throw error;

  const rows = (data ?? []) as StudentSessionResourceRow[];

  return rows
    .map((row): StudentUcatSessionResource | null => {
      if (row.question_set_id) {
        return {
          id: row.id ?? "",
          type: "set",
          question_set_id: row.question_set_id,
        };
      }
      if (row.ucat_mock_id) {
        return {
          id: row.id ?? "",
          type: "mock",
          ucat_mock_id: row.ucat_mock_id,
        };
      }
      if (row.question_stem_id) {
        return {
          id: row.id ?? "",
          type: "stem",
          question_stem_id: row.question_stem_id,
        };
      }
      if (row.ucat_learning_module_id) {
        return {
          id: row.id ?? "",
          type: "lesson",
          ucat_learning_module_id: row.ucat_learning_module_id,
        };
      }
      return null;
    })
    .filter((item): item is StudentUcatSessionResource => item !== null);
}

export async function getCompletedSessionResourceIds(): Promise<string[]> {
  const supabase = getClient();
  const { data, error } = await supabase
    .from("vstudent_ucat_session_resource_progress")
    .select("session_resource_id");
  if (error) throw error;
  return (data ?? [])
    .map((row) => row.session_resource_id)
    .filter((id): id is string => typeof id === "string");
}

export async function completeSessionResource(resourceId: string) {
  const response = await fetch(
    `/api/ucat/session-resources/${encodeURIComponent(resourceId)}/completion`,
    { method: "POST" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(body.error ?? "Unable to save completion");
  }
}
