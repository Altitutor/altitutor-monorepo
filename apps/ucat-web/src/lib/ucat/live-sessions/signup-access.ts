import { NextResponse } from "next/server";
import { resolveUcatPortalAccess } from "@/features/auth/server/portal-access";

export async function liveSignupAccessFailure(userId: string): Promise<NextResponse | null> {
  const result = await resolveUcatPortalAccess(userId);
  if (result.status === "unavailable") return NextResponse.json({ error: "Account access unavailable" }, { status: 503 });
  if (result.status !== "allowed" || result.userId !== userId || result.access.activeStaffRole || result.access.signupCompleted !== true) {
    return NextResponse.json({ error: "Complete UCAT signup before joining a session" }, { status: 403 });
  }
  return null;
}
