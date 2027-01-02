import "server-only";
import type { Database } from "@altitutor/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MailboxPolicy } from "@altitutor/email";
import { getMailboxPolicy } from "./config";

export class MailboxIdentityUnavailableError extends Error {}

export async function ensureMailboxIdentity(
  db: SupabaseClient<Database>,
  policy: MailboxPolicy = getMailboxPolicy(),
) {
  const result = await db.rpc("email_assert_mailbox", {
    p_address: policy.address,
  });
  if (result.error) {
    const message =
      "Mailbox identity differs from the database binding or is unavailable. Existing mail was preserved.";
    // The current RPC uses P0001 for multiple rejections.
    if (
      result.status === 400 &&
      result.error.code === "P0001" &&
      result.error.message ===
        "Mailbox identity differs from the database binding. Use the matching database; existing mail was preserved."
    ) {
      throw new Error(message);
    }
    throw new MailboxIdentityUnavailableError(message);
  }
  if (result.data !== policy.address)
    throw new MailboxIdentityUnavailableError(
      "The mailbox database identity could not be verified.",
    );
  return policy;
}
