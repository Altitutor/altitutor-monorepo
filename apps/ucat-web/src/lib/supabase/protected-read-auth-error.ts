import { isUnauthenticatedUserError } from "@altitutor/shared";
import type { AuthError } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export function protectedReadAuthErrorResponse(error: AuthError) {
  if (isUnauthenticatedUserError(error)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({ error: "Failed to get user" }, { status: 500 });
}
