import { NextRequest, NextResponse } from "next/server";
import { captureApiError } from "@/lib/sentry/capture-api-error";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { protectedReadAuthErrorResponse } from "@/lib/supabase/protected-read-auth-error";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  parseUcatInterfacePreferences,
  parseUcatInterfacePreferencesPatch,
} from "@/features/interface-preferences/model/types";

import { UCAT_PREFERENCES_ACCOUNT_HEADER } from "@/features/interface-preferences/api/interface-preferences-api";

const APP_KEY = "ucat-web";

export async function GET(request: NextRequest) {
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

  const expectedAccount = request.headers.get(UCAT_PREFERENCES_ACCOUNT_HEADER);
  if (expectedAccount !== null && expectedAccount !== user.id) {
    return NextResponse.json({ error: "Account changed" }, { status: 409 });
  }

  const { data, error } = await supabase
    .from("vstudent_ucat_interface_preferences")
    .select("preferences")
    .eq("app_key", APP_KEY)
    .maybeSingle();
  if (error) {
    captureApiError(error, "/api/ucat/interface-preferences");
    return NextResponse.json(
      { error: "Failed to load interface preferences" },
      { status: 500 },
    );
  }
  return NextResponse.json({
    preferences: parseUcatInterfacePreferences(data?.preferences),
  });
}

export async function PATCH(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) {
    return NextResponse.json({ error: "Failed to get user" }, { status: 500 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Older tabs send no account header. New clients bind the edit to its
  // initiating account, independently of the authenticated cookie check.
  const expectedAccount = request.headers.get(UCAT_PREFERENCES_ACCOUNT_HEADER);
  if (expectedAccount !== null && expectedAccount !== user.id) {
    return NextResponse.json({ error: "Account changed" }, { status: 409 });
  }
  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: "Server write client not configured" },
      { status: 500 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    preferences?: unknown;
  } | null;
  const patch = parseUcatInterfacePreferencesPatch(body?.preferences);
  if (!patch || Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: "Invalid interface preferences" },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    "merge_ucat_interface_preferences",
    { p_auth_user_id: user.id, p_patch: patch },
  );
  if (error) {
    captureApiError(error, "/api/ucat/interface-preferences");
    return NextResponse.json(
      { error: "Failed to save interface preferences" },
      { status: 500 },
    );
  }

  return NextResponse.json({ preferences: parseUcatInterfacePreferences(data) });
}
