import "server-only";
import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { getServerSupabaseAdmin } from "@/shared/lib/supabase/server";
import { interpretationSchema, type Interpretation } from "../suggestions";

const reservationSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cached"), outcome: interpretationSchema }),
  z.object({ status: z.literal("pending"), id: z.uuid() }),
  z.object({ status: z.literal("reserved"), id: z.uuid() }),
  z.object({ status: z.literal("limited") }),
]);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function generateOnce(
  scope: string,
  input: string,
  generate: () => Promise<Interpretation>,
): Promise<Interpretation | null> {
  const db = getServerSupabaseAdmin();
  if (!db) return null;
  const { data, error } = await db.rpc("reserve_admin_quick_reply", {
    p_input_hash: hash(`${scope}\n${input}`),
    p_scope_hash: hash(scope),
  });
  if (error) return null;
  const reservation = reservationSchema.safeParse(data).data;
  if (!reservation || reservation.status === "limited") return null;
  if (reservation.status === "cached") return reservation.outcome;
  if (reservation.status === "pending") {
    for (let poll = 0; poll < 16; poll += 1) {
      await setTimeout(750);
      const { data: result, error: readError } = await db.from("admin_quick_reply_generations")
        .select("outcome,finished_at").eq("id", reservation.id).maybeSingle();
      if (readError || !result) return null;
      if (result.finished_at) return interpretationSchema.safeParse(result.outcome).data ?? null;
    }
    return null;
  }

  let outcome: Interpretation | null = null;
  try {
    outcome = await generate();
  } catch {
    // Keep the reservation counted when billing may have occurred.
  }
  await db.from("admin_quick_reply_generations").update({
    outcome,
    finished_at: new Date().toISOString(),
  }).eq("id", reservation.id);
  return outcome;
}
