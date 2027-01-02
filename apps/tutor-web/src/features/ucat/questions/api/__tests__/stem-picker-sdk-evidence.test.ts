/**
 * @jest-environment node
 * @jest-environment-options {"customExportConditions":["browser"]}
 */
import * as Sentry from "@sentry/nextjs";
import { sentryWebCompatibilityOptions } from "@altitutor/shared";
import { sanitizeStemPickerEvent } from "@/lib/sentry/stem-picker-evidence";
import { getSupabaseClient } from "@/shared/lib/supabase/client";
import { ucatQuestionsApi } from "../questions";

type BrowserClient = NonNullable<ReturnType<typeof Sentry.init>>;

it("emits one scrubbed timeout after the real SDK warms its query instrumentation", async () => {
  const events: Sentry.ErrorEvent[] = [];
  const automaticEvents: Sentry.ErrorEvent[] = [];
  const timeout = { code: "57014", message: "synthetic provider message", details: "synthetic provider detail", hint: "synthetic provider hint" };
  const cursor = "synthetic cursor not for telemetry";
  const firstRow = { id: "synthetic first row" };
  const secondRow = { id: "synthetic second row" };
  const denied = { code: "42501", message: "synthetic permission control", details: null, hint: null };
  let pickerFailure: "first" | "continuation" | "non-500" | undefined = "continuation";
  let unrelatedFailure = false;
  const environment = jest.replaceProperty(process, "env", {
    ...process.env,
    NEXT_PUBLIC_SENTRY_DSN: "https://public@example.invalid/1",
    NEXT_PUBLIC_SUPABASE_URL: "http://localhost:9999",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic key",
  });
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/rest/v1/rpc/tutor_ucat_list_stem_picker_catalog") {
      const args: { p_after_id?: string; p_published_only?: boolean } = JSON.parse(String(init?.body));
      if (args.p_after_id !== undefined) expect(args.p_after_id).toBe(cursor);
      if (args.p_published_only) return Response.json(denied, { status: 403 });
      if (pickerFailure === "non-500") return Response.json(timeout, { status: 400 });
      if (pickerFailure === (args.p_after_id ? "continuation" : "first")) return Response.json(timeout, { status: 500 });
      if (!args.p_after_id) return Response.json({ items: [firstRow], nextCursor: cursor });
      return Response.json({ items: [secondRow], nextCursor: null });
    }
    if (path === "/rest/v1/vtutor_ucat_question_stem_detail") {
      return unrelatedFailure ? Response.json(timeout, { status: 500 }) : Response.json([]);
    }
    throw new Error(`Unexpected offline request ${path}`);
  });
  const transport: NonNullable<ReturnType<BrowserClient["getTransport"]>> = {
    send: async (envelope) => {
      for (const [{ type }, payload] of envelope[1]) {
        if (type === "event" && typeof payload === "object" && !(payload instanceof Uint8Array)) {
          events.push(payload as Sentry.ErrorEvent);
        }
      }
      return { statusCode: 200 };
    },
    flush: async () => true,
  };
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    defaultIntegrations: false,
    ...sentryWebCompatibilityOptions(),
    tracesSampleRate: 0,
    initialScope: { user: { id: "synthetic user" }, extra: { data: "synthetic scope data" } },
    beforeSend: (event, hint) => {
      if (event.exception?.values?.some(value => value.mechanism?.type === "auto.db.supabase.postgres")) {
        automaticEvents.push(event);
      }
      return sanitizeStemPickerEvent(event, hint);
    },
    transport: () => transport,
  });
  try {
    const client = getSupabaseClient();
    const warm = await client.from("vtutor_ucat_question_stem_detail").select("id");
    expect(warm.status).toBe(200);
    await expect(ucatQuestionsApi.getStemCatalog()).rejects.toEqual(timeout);
    await Sentry.flush(1000);
    expect(events).toHaveLength(1);
    expect(events[0]?.fingerprint).toEqual(["tutor-ucat-stem-picker-statement-timeout"]);
    expect(events[0]?.tags?.["ucat.stem_picker.stage"]).toBe("continuation");
    expect(events[0]?.sdk?.packages?.map(pkg => pkg.name)).toContain("npm:@sentry/react");
    expect(automaticEvents).toHaveLength(1);
    expect(JSON.stringify(automaticEvents)).not.toMatch(/synthetic (provider|cursor|first row|second row|key)/);
    expect(JSON.stringify(events)).not.toMatch(/synthetic (provider|cursor|first row|second row|key|user|scope data)/);

    pickerFailure = "first";
    await expect(ucatQuestionsApi.getStemCatalog()).rejects.toEqual(timeout);
    await Sentry.flush(1000);
    expect(events).toHaveLength(2);
    expect(events[1]?.tags?.["ucat.stem_picker.stage"]).toBe("first");
    expect(automaticEvents).toHaveLength(2);
    expect(JSON.stringify(events)).not.toMatch(/synthetic (provider|cursor|first row|second row|key|user|scope data)/);

    pickerFailure = undefined;
    await expect(ucatQuestionsApi.getStemCatalog()).resolves.toEqual([firstRow, secondRow]);
    await Sentry.flush(1000);
    expect(events).toHaveLength(2);

    unrelatedFailure = true;
    await expect(ucatQuestionsApi.getStemCatalog({ publishedOnly: true })).rejects.toEqual(denied);
    expect((await client.from("vtutor_ucat_question_stem_detail").select("id")).error).toEqual(timeout);
    pickerFailure = "non-500";
    await expect(ucatQuestionsApi.getStemCatalog()).rejects.toEqual(timeout);
    await Sentry.flush(1000);
    expect(events.slice(2).map(event => event.exception?.values?.at(-1))).toEqual([
      expect.objectContaining({ value: denied.message, mechanism: expect.objectContaining({ type: "auto.db.supabase.postgres" }) }),
      expect.objectContaining({ value: timeout.message, mechanism: expect.objectContaining({ type: "auto.db.supabase.postgres" }) }),
      expect.objectContaining({ value: timeout.message, mechanism: expect.objectContaining({ type: "auto.db.supabase.postgres" }) }),
    ]);
  } finally {
    await Sentry.close(1000);
    fetch.mockRestore();
    environment.restore();
  }
});
