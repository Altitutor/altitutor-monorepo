import "server-only";
import {
  ensureMailboxIdentity,
  MailboxIdentityUnavailableError,
} from "./identity";
import { createClient } from "@/shared/lib/supabase/server-ssr";
import { getServerSupabaseAdmin } from "@/shared/lib/supabase/server";

export async function emailStaffAccess(adminFetch?: typeof fetch) {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { error: "Unauthorized", status: 401 } as const;
  const active = await db.rpc("is_adminstaff_active");
  if (active.error || !active.data)
    return { error: "Forbidden", status: 403 } as const;
  const staff = await db
    .from("staff")
    .select("id,first_name,last_name")
    .eq("user_id", user.id)
    .eq("role", "ADMINSTAFF")
    .eq("status", "ACTIVE")
    .single();
  const admin = getServerSupabaseAdmin(adminFetch);
  if (staff.error || !staff.data || !admin)
    return { error: "Server configuration unavailable", status: 503 } as const;
  return { db, admin, staff: staff.data };
}

export async function emailAccess(
  { reportIdentityOutage = false, adminFetch }: {
    reportIdentityOutage?: boolean;
    adminFetch?: typeof fetch;
  } = {},
) {
  const access = await emailStaffAccess(adminFetch);
  if (access.error !== undefined) return { error: access.error, status: access.status };
  try {
    const mailbox = await ensureMailboxIdentity(access.admin);
    return { ...access, mailbox };
  } catch (error) {
    return {
      error:
        reportIdentityOutage && error instanceof MailboxIdentityUnavailableError
          ? "Mailbox verification is temporarily unavailable. Try again shortly."
          : "Mailbox configuration does not match this database. Existing mail was preserved.",
      status: 503,
    } as const;
  }
}
