import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEmailDraftEditor } from "../useEmailDraftEditor";
import type { EmailMessage, MailboxData } from "../../types";

const draft: EmailMessage = {
  id: "provider-draft",
  threadId: "thread",
  subject: "Subject",
  bodyText: "Original",
  sender: "admin@example.test",
  to: ["parent@example.test"],
  cc: [],
  bcc: [],
  draft: true,
  removed: false,
  changeKey: "v1",
};
const mailbox: MailboxData = {
  threads: [],
  hasMore: false,
  folders: [],
  staff: [],
  currentStaffId: "staff",
  configured: true,
  mailboxAddress: "admin@example.test",
  mailboxEnvironment: "development",
  signature: "",
  templates: [],
  sync: [],
};
const originalFetch = global.fetch;
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: () => "fa250000-0000-4000-8000-000000000099",
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
it("saves the spacing of an older AdminWeb draft before sending it without edits", async () => {
  const olderDraft: EmailMessage = {
    ...draft,
    draftMode: "reply",
    bodyHtml: "<p>Original<br></p><p></p><p><br></p><p>After the gap</p>",
  };
  const commands: Array<{
    action: string;
    changeKey?: string;
    content?: { bodyHtml: string };
  }> = [];
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body)) as (typeof commands)[number];
    commands.push(command);
    return {
      ok: true,
      json: async () =>
        command.action === "save"
          ? { state: "saved", message: { ...olderDraft, changeKey: "v2" } }
          : { state: "queued" },
    } as Response;
  });
  const { result } = renderHook(
    () =>
      useEmailDraftEditor({ draft: olderDraft, mailbox, onClose: () => {} }),
    { wrapper },
  );
  expect(result.current.dirty).toBe(false);
  expect(commands).toHaveLength(0);
  await act(async () => {
    await result.current.send();
  });
  expect(commands.map((command) => command.action)).toEqual(["save", "send"]);
  expect(commands[0].content?.bodyHtml).toMatch(/line-height:\s*24px/);
  expect(commands[0].content?.bodyHtml).toContain("&nbsp;");
  expect(commands[0].content?.bodyHtml).toContain("Original<br>&nbsp;");
  expect(commands[0].content?.bodyHtml).toMatch(/><br>&nbsp;<\/p>/);
  expect(commands[1].changeKey).toBe("v2");
});

it.each([
  [999_950, true],
  [999_985, false],
])(
  "keeps a %i-character draft sendable within the HTML limit",
  async (length, roomForBlankLine) => {
    const olderDraft: EmailMessage = {
      ...draft,
      draftMode: "new",
      bodyHtml: `<p>${"x".repeat(length)}</p><p></p>`,
    };
    const commands: Array<{ action: string; content?: { bodyHtml: string } }> =
      [];
    global.fetch = jest.fn(async (_url, init) => {
      const command = JSON.parse(
        String(init?.body),
      ) as (typeof commands)[number];
      commands.push(command);
      return {
        ok: true,
        json: async () =>
          command.action === "save"
            ? { state: "saved", message: { ...olderDraft, changeKey: "v2" } }
            : { state: "queued" },
      } as Response;
    });
    const { result } = renderHook(
      () =>
        useEmailDraftEditor({ draft: olderDraft, mailbox, onClose: () => {} }),
      { wrapper },
    );
    act(() => result.current.patch({ subject: "New subject" }));
    await act(async () => {
      await result.current.send();
    });
    expect(commands.map((command) => command.action)).toEqual(["save", "send"]);
    expect(commands[0].content?.bodyHtml).toBe(
      roomForBlankLine
        ? olderDraft.bodyHtml?.replace("<p></p>", "<p>&nbsp;</p>")
        : olderDraft.bodyHtml,
    );
  },
);

it.each([undefined, "forward"] as const)(
  "leaves provider history outside the authored spacing policy for draft mode %s",
  async (draftMode) => {
    const providerDraft: EmailMessage = {
      ...draft,
      draftMode,
      bodyHtml:
        draftMode === "forward"
          ? "<p>Original</p><p>Forwarded message from Alex</p>"
          : '<p>Original</p><div id="divRplyFwdMsg"><p>History</p></div>',
    };
    let savedHtml: string | undefined;
    global.fetch = jest.fn(async (_url, init) => {
      const command = JSON.parse(String(init?.body)) as {
        content: { bodyHtml: string };
      };
      savedHtml = command.content.bodyHtml;
      return {
        ok: true,
        json: async () => ({
          state: "saved",
          message: { ...providerDraft, changeKey: "v2" },
        }),
      } as Response;
    });
    const { result } = renderHook(
      () =>
        useEmailDraftEditor({
          draft: providerDraft,
          mailbox,
          onClose: () => {},
        }),
      { wrapper },
    );
    const editorHtml = "<p>Updated draft</p><p>History</p>";
    act(() => result.current.patch({ bodyHtml: editorHtml }));
    await act(async () => {
      await result.current.save();
    });
    expect(savedHtml).toBe(editorHtml);
  },
);

it("keeps provider history intact through an authored reply edit, reopen and send", async () => {
  const history =
    '<div id="divRplyFwdMsg"><p style="margin: 12px">History</p></div>';
  const olderReply: EmailMessage = {
    ...draft,
    draftMode: "reply",
    bodyHtml: "<p>Original</p>" + history,
  };
  let saved = olderReply;
  const commands: string[] = [];
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body)) as {
      action: string;
      content: { bodyHtml: string };
    };
    commands.push(command.action);
    if (command.action === "save") {
      saved = { ...saved, bodyHtml: command.content.bodyHtml, changeKey: "v2" };
    }
    return {
      ok: true,
      json: async () =>
        command.action === "save"
          ? { state: "saved", message: saved }
          : { state: "queued" },
    } as Response;
  });
  const reply = renderHook(
    () =>
      useEmailDraftEditor({ draft: olderReply, mailbox, onClose: () => {} }),
    { wrapper },
  );
  expect(reply.result.current.content.bodyHtml).toBe("<p>Original</p>");
  expect(reply.result.current.providerHistory).toBe(history);
  act(() =>
    reply.result.current.patch({
      bodyText: "Updated",
      bodyHtml: "<p>Updated</p><p></p>",
    }),
  );
  await act(async () => {
    expect(await reply.result.current.save()).toBe(true);
  });
  expect(saved.bodyHtml).toMatch(/line-height:\s*24px/);
  expect(saved.bodyHtml?.endsWith(history)).toBe(true);
  reply.unmount();

  const reopened = renderHook(
    () => useEmailDraftEditor({ draft: saved, mailbox, onClose: () => {} }),
    { wrapper },
  );
  expect(reopened.result.current.providerHistory).toBe(history);
  expect(reopened.result.current.content.bodyHtml).not.toContain("History");
  await act(async () => {
    await reopened.result.current.send();
  });
  expect(commands).toEqual(["save", "send"]);
  expect(saved.bodyHtml?.endsWith(history)).toBe(true);
});

it.each(["marked", "flattened"] as const)(
  "does not repeat %s provider history when recovering an older draft",
  async (representation) => {
    const history =
      '<blockquote type="cite"><p>We can meet nowhere</p></blockquote>';
    const flattenedBody = "<p>Updated</p><p>We can meet now here</p>";
    let prepareClose!: () => Promise<boolean>;
    const reply: EmailMessage = {
      ...draft,
      draftMode: "reply",
      bodyHtml: "<p>Original</p>" + history,
    };
    localStorage.setItem(
      "email-draft-recovery:staff:provider-draft",
      JSON.stringify({
        subject: "Recovered subject",
        bodyHtml: representation === "marked" ? reply.bodyHtml : flattenedBody,
        bodyText: "Original",
        to: "parent@example.test",
        cc: "",
        bcc: "",
      }),
    );
    let savedHtml: string | undefined;
    global.fetch = jest.fn(async (_url, init) => {
      const command = JSON.parse(String(init?.body)) as {
        action: string;
        content: { bodyHtml: string };
      };
      if (command.action === "save") savedHtml = command.content.bodyHtml;
      return {
        ok: true,
        json: async () => ({
          state: "saved",
          message: { ...reply, bodyHtml: savedHtml, changeKey: "v2" },
        }),
      } as Response;
    });
    const registerForClose = (_id: string, close: () => Promise<boolean>) => {
      prepareClose = close;
      return () => {};
    };
    const initial = renderHook(
      () =>
        useEmailDraftEditor({
          draft: reply,
          mailbox,
          registerForClose,
          onClose: () => {},
        }),
      { wrapper },
    );
    const { result } = initial;
    expect(result.current.recovery).not.toBeNull();
    act(() => result.current.patch({ subject: "An unsaved envelope edit" }));
    act(() => result.current.recoverText());
    await act(async () => {
      expect(await prepareClose()).toBe(true);
    });
    if (representation === "marked") {
      expect(savedHtml?.split(history)).toEqual([
        expect.stringMatching(/line-height:\s*24px/),
        "",
      ]);
    } else {
      const rawBody = `<div id="altitutor-recovered-mail-body">${flattenedBody}</div>`;
      expect(savedHtml).toBe(rawBody);
      initial.unmount();
      const reopened = renderHook(
        () =>
          useEmailDraftEditor({
            draft: { ...reply, bodyHtml: savedHtml },
            mailbox,
            onClose: () => {},
          }),
        { wrapper },
      );
      expect(reopened.result.current.content.bodyHtml).toBe(flattenedBody);
      act(() =>
        reopened.result.current.patch({ subject: "Only the subject changed" }),
      );
      await act(async () => {
        expect(await reopened.result.current.save()).toBe(true);
      });
      expect(savedHtml).toBe(rawBody);
      act(() =>
        reopened.result.current.patch({
          bodyHtml: flattenedBody + "<p></p><p>New text</p>",
        }),
      );
      await act(async () => {
        expect(await reopened.result.current.save()).toBe(true);
      });
      expect(savedHtml).toContain("We can meet now here");
      expect(savedHtml).toContain("&nbsp;");
      expect(savedHtml).not.toContain(history);
    }
  },
);

it("keeps a wrapper around a nested Outlook quote stable across envelope-only saves", async () => {
  const history = '<div id="divRplyFwdMsg"><p>Older text</p></div>';
  let saved: EmailMessage = {
    ...draft,
    draftMode: "reply",
    bodyHtml: `<div id="body-wrapper"><p>My reply</p>${history}</div>`,
  };
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body)) as {
      content: { bodyHtml: string };
    };
    saved = { ...saved, bodyHtml: command.content.bodyHtml };
    return {
      ok: true,
      json: async () => ({ state: "saved", message: saved }),
    } as Response;
  });
  for (const subject of ["First envelope edit", "Second envelope edit"]) {
    const editor = renderHook(
      () => useEmailDraftEditor({ draft: saved, mailbox, onClose: () => {} }),
      { wrapper },
    );
    act(() => editor.result.current.patch({ subject }));
    await act(async () => {
      expect(await editor.result.current.save()).toBe(true);
    });
    expect(saved.bodyHtml?.match(/id="body-wrapper"/g)).toHaveLength(1);
    expect(saved.bodyHtml).toMatch(
      /<p style="[^"]*line-height:\s*24px[^"]*">My reply<\/p>/,
    );
    expect(saved.bodyHtml).toContain(history);
    editor.unmount();
  }
});

it("keeps local text with the newer provider history after a draft conflict", async () => {
  const oldHistory = '<blockquote type="cite"><p>Old history</p></blockquote>';
  const newHistory =
    '<blockquote type="cite"><p>Updated history</p></blockquote>';
  const reply: EmailMessage = {
    ...draft,
    draftMode: "reply",
    bodyHtml: `<div id="body-wrapper"><p>Original</p>${oldHistory}</div>`,
  };
  const commands: Array<{ bodyHtml: string; expectedChangeKey: string }> = [];
  global.fetch = jest.fn(async (_url, init) => {
    const { content } = JSON.parse(String(init?.body)) as {
      content: (typeof commands)[number];
    };
    commands.push(content);
    return {
      ok: true,
      json: async () =>
        commands.length === 1
          ? {
              state: "conflict",
              message: {
                ...reply,
                changeKey: "v2",
                bodyHtml: `<div id="body-wrapper"><p>Edited in Outlook</p>${newHistory}</div>`,
              },
            }
          : { state: "saved", message: { ...reply, changeKey: "v3" } },
    } as Response;
  });
  const { result } = renderHook(
    () => useEmailDraftEditor({ draft: reply, mailbox, onClose: () => {} }),
    { wrapper },
  );
  act(() => result.current.patch({ subject: "Keep my subject" }));
  await act(async () => {
    expect(await result.current.save()).toBe(false);
  });
  act(() => result.current.chooseVersion(true));
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  expect(commands[1].expectedChangeKey).toBe("v2");
  expect(commands[1].bodyHtml).toContain("Original");
  expect(commands[1].bodyHtml).not.toContain("Edited in Outlook");
  expect(commands[1].bodyHtml).toContain(newHistory);
  expect(commands[1].bodyHtml.match(/id="body-wrapper"/g)).toHaveLength(1);
  expect(commands[1].bodyHtml).not.toContain(oldHistory);
});

it("rejoins a near-limit reply under one shared wrapper after a provider conflict", async () => {
  const oldHistory = '<blockquote type="cite"><p>Old history</p></blockquote>';
  const newHistory = '<blockquote type="cite"><p>New history</p></blockquote>';
  const wrapped = (prefix: string, history: string) =>
    `<div class="shared-mail-wrapper"><p>${prefix}</p>${history}</div>`;
  const localText = "x".repeat(999_990 - wrapped("", oldHistory).length);
  const reply: EmailMessage = {
    ...draft,
    draftMode: "reply",
    bodyHtml: wrapped(localText, oldHistory),
  };
  const commands: Array<{ bodyHtml: string; expectedChangeKey: string }> = [];
  global.fetch = jest.fn(async (_url, init) => {
    const { content } = JSON.parse(String(init?.body)) as {
      content: (typeof commands)[number];
    };
    commands.push(content);
    return {
      ok: true,
      json: async () =>
        commands.length === 1
          ? {
              state: "conflict",
              message: {
                ...reply,
                changeKey: "v2",
                bodyHtml: wrapped("y".repeat(localText.length), newHistory),
              },
            }
          : { state: "saved", message: { ...reply, changeKey: "v3" } },
    } as Response;
  });
  const { result } = renderHook(
    () => useEmailDraftEditor({ draft: reply, mailbox, onClose: () => {} }),
    { wrapper },
  );
  act(() => result.current.patch({ subject: "Keep my subject" }));
  await act(async () => {
    expect(await result.current.save()).toBe(false);
  });
  act(() => result.current.chooseVersion(true));
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  expect(commands[1]).toMatchObject({ expectedChangeKey: "v2" });
  expect(commands[1].bodyHtml).toBe(wrapped(localText, newHistory));
});

it("preserves editable text and blocks a repeat submission after an uncertain send", async () => {
  let submissions = 0;
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body)) as { action: string };
    if (command.action === "send") {
      submissions++;
      throw new Error("lost response");
    }
    return {
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v2" },
      }),
    } as Response;
  });
  const { result } = renderHook(
    () => useEmailDraftEditor({ draft, mailbox, onClose: () => {} }),
    { wrapper },
  );
  act(() => result.current.patch({ bodyText: "Keep this text" }));
  await act(async () => {
    await result.current.send();
  });
  expect(result.current.content.bodyText).toBe("Keep this text");
  expect(result.current.blocked).toBe(true);
  await act(async () => {
    await result.current.send();
  });
  expect(submissions).toBe(1);
});
it("promotes a preparing draft without replacing text typed before Microsoft responds", async () => {
  let complete!: (value: { message: EmailMessage }) => void;
  const draftReady = new Promise<{ message: EmailMessage }>((resolve) => {
    complete = resolve;
  });
  const saved: Array<{ id: string; content: { bodyText: string } }> = [];
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body));
    saved.push(command);
    return {
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v2" },
      }),
    } as Response;
  });
  const { result } = renderHook(
    () =>
      useEmailDraftEditor({
        draft: { ...draft, id: "local:reply" },
        mailbox,
        draftReady,
        onClose: () => {},
      }),
    { wrapper },
  );
  act(() =>
    result.current.patch({
      bodyText: "Typed during preparation",
      subject: "Edited subject",
    }),
  );
  expect(await result.current.save()).toBe(false);
  await act(async () =>
    complete({ message: { ...draft, subject: "Provider subject" } }),
  );
  await waitFor(() => expect(result.current.preparing).toBe(false));
  expect(result.current.content.subject).toBe("Edited subject");
  await act(async () => {
    await result.current.save();
  });
  expect(saved[0]).toMatchObject({
    id: "provider-draft",
    content: { bodyText: "Typed during preparation" },
  });
});

it("keeps a later edit dirty until it is saved against the advanced provider version", async () => {
  let complete!: (value: Response) => void;
  const requests: Array<{
    content: { expectedChangeKey: string; bodyText: string };
  }> = [];
  global.fetch = jest.fn(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    if (requests.length === 1)
      return new Promise<Response>((resolve) => {
        complete = resolve;
      });
    return {
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v3" },
      }),
    } as Response;
  });
  const { result } = renderHook(
    () => useEmailDraftEditor({ draft, mailbox, onClose: () => {} }),
    { wrapper },
  );
  act(() => result.current.patch({ bodyText: "First edit" }));
  let saving!: Promise<boolean>;
  act(() => {
    saving = result.current.save();
  });
  await waitFor(() => expect(requests).toHaveLength(1));
  act(() => result.current.patch({ bodyText: "Latest edit" }));
  await act(async () => {
    complete({
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v2" },
      }),
    } as Response);
    expect(await saving).toBe(false);
  });
  expect(result.current.dirty).toBe(true);
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
  expect(requests[1]).toMatchObject({
    content: { expectedChangeKey: "v2", bodyText: "Latest edit" },
  });
  expect(result.current.dirty).toBe(false);
});

it("keeps conflicting text available and saves it only after the editor chooses a version", async () => {
  let attempts = 0;
  global.fetch = jest.fn(
    async () =>
      ({
        ok: true,
        json: async () =>
          ++attempts === 1
            ? {
                state: "conflict",
                message: {
                  ...draft,
                  bodyText: "Outlook edit",
                  changeKey: "v2",
                },
              }
            : { state: "saved", message: { ...draft, changeKey: "v3" } },
      }) as Response,
  );
  const { result } = renderHook(
    () => useEmailDraftEditor({ draft, mailbox, onClose: () => {} }),
    { wrapper },
  );
  act(() => result.current.patch({ bodyText: "Portal edit" }));
  await act(async () => {
    expect(await result.current.save()).toBe(false);
  });
  expect(result.current.content.bodyText).toBe("Portal edit");
  expect(result.current.conflict?.bodyText).toBe("Outlook edit");
  act(() => result.current.chooseVersion(true));
  await act(async () => {
    expect(await result.current.save()).toBe(true);
  });
});

it("waits for a save and queued attachment removal before releasing a closing draft", async () => {
  let saved!: (value: Response) => void;
  let removed!: (value: Response) => void;
  let prepareClose!: () => Promise<boolean>;
  const actions: string[] = [];
  global.fetch = jest.fn(async (_url, init) => {
    const command = JSON.parse(String(init?.body)) as { action: string };
    actions.push(command.action);
    if (actions.length === 1)
      return new Promise<Response>((resolve) => {
        saved = resolve;
      });
    if (command.action === "removeAttachment")
      return new Promise<Response>((resolve) => {
        removed = resolve;
      });
    return {
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v3" },
      }),
    } as Response;
  });
  const registerForClose = (_id: string, close: () => Promise<boolean>) => {
    prepareClose = close;
    return () => {};
  };
  const { result } = renderHook(
    () =>
      useEmailDraftEditor({
        draft,
        mailbox,
        registerForClose,
        onClose: () => {},
      }),
    { wrapper },
  );
  act(() => result.current.patch({ bodyText: "Save before closing" }));
  let saving!: Promise<boolean>;
  act(() => {
    saving = result.current.save();
  });
  await waitFor(() => expect(actions).toEqual(["save"]));
  act(() => result.current.removeAttachment("file-one", "file.pdf"));
  let closing!: Promise<boolean>;
  act(() => {
    closing = prepareClose();
  });
  expect(actions).toEqual(["save"]);
  await act(async () => {
    saved({
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v2" },
      }),
    } as Response);
    await saving;
  });
  await waitFor(() => expect(actions).toContain("removeAttachment"));
  expect(actions).not.toContain("releaseDraft");
  await act(async () => {
    removed({
      ok: true,
      json: async () => ({
        state: "saved",
        message: { ...draft, changeKey: "v3" },
      }),
    } as Response);
    expect(await closing).toBe(true);
  });
  expect(actions.at(-1)).toBe("releaseDraft");
});
