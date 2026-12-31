import { captureApiError } from "@/lib/sentry/capture-api-error";
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { protectedReadAuthErrorResponse } from "@/lib/supabase/protected-read-auth-error";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getQuotaUsageForStudent } from "@/lib/ucat/quota/quota-service";

/**
 * GET /api/ucat/quota-usage
 * Returns UCAT Free quota usage per area for the current student.
 */
export async function GET() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError) {
    return protectedReadAuthErrorResponse(authError);
  }

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Server not configured" },
      { status: 503 },
    );
  }

  const { data: student, error: studentError } = await supabaseAdmin
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (studentError) {
    return NextResponse.json(
      { error: "Failed to resolve student" },
      { status: 500 },
    );
  }

  if (!student) {
    return NextResponse.json(
      { error: "No student profile found" },
      { status: 404 },
    );
  }

  try {
    const usage = await getQuotaUsageForStudent(supabaseAdmin, student.id);
    if (usage) return NextResponse.json(usage);
  } catch (error) {
    captureApiError(error, "/api/ucat/quota-usage");
  }

  return NextResponse.json(
    { error: "Failed to load quota usage" },
    { status: 500 },
  );
}
