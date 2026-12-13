import { randomUUID } from "node:crypto";
import { useEffect, useState, useRef, type ComponentRef } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider, RichTextEditor } from "@altitutor/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuickActionsProvider, useQuickActions } from "@/shared/contexts/QuickActionsContext";
import { RecordActionsProvider } from "@/features/command-palette/RecordActionsContext";
import { ActionsMenu } from "@/shared/components/ActionsMenu";
import { EntityActionChip } from "@/shared/components/EntityActionChip";
import { classStudentReferenceActions } from "@/features/classes/utils/classReferenceActions";
import { Minus } from "lucide-react";
import { EntityReferenceHovers } from "../EntityReferenceHovers";
import { EntityReferencePreview } from "../EntityReferenceHovers";
import { ReferenceActions } from "../ReferenceActions";
import * as workItemApi from "@/features/work-item-editing/api";
import { ReferenceActionList } from "../ReferenceActionList";

import { RichTextTemplateRecordActions } from '@/features/rich-text-templates/components/RichTextTemplateMenuItems';

beforeAll(() => {
  Object.defineProperty(globalThis.crypto, "randomUUID", { value: randomUUID, configurable: true });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView = jest.fn();
  Range.prototype.getClientRects ??= () => document.body.getClientRects();
  Range.prototype.getBoundingClientRect ??= () => document.body.getBoundingClientRect();
});
jest.mock("@/features/work-item-editing/api", () => ({
  ...jest.requireActual("@/features/work-item-editing/api"),
  readWorkItem: jest.fn(),
  patchWorkItem: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

function Fixture() {
  const [destination, setDestination] = useState(false);
  const [logged, setLogged] = useState(false);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        type: string;
        id: string;
      };
      window.history.replaceState({}, "", `/sessions/${detail.id}`);
      setDestination(true);
    };
    window.addEventListener("mentionClick", open);
    return () => window.removeEventListener("mentionClick", open);
  }, []);
  return (
    <>
      <EntityReferencePreview type="session" id="requested-session" />
      {destination && (
        <ActionsMenu
          type="session"
          entityId="requested-session"
          hasTutorLog={false}
          onLogSession={() => setLogged(true)}
          onOpenInPage={() => undefined}
        />
      )}
      {logged && <p>The requested session log opened</p>}
    </>
  );
}

it("shows session actions below preview information and runs the requested record handler after navigation", async () => {
  window.history.replaceState({}, "", "/classes/current-class");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      title: "Maths session",
      fields: [{ label: "Time", value: "4 pm" }],
      logged: false,
      actionState: { sessionType: "CLASS" },
    }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  try {
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <QuickActionsProvider>
            <RecordActionsProvider>
              <Fixture />
            </RecordActionsProvider>
          </QuickActionsProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByRole("option", { name: "Open session" }),
    ).toBeVisible();
    await userEvent.click(await screen.findByRole("option", { name: "Log session" }));
    expect(
      await screen.findByText("The requested session log opened"),
    ).toBeVisible();
    expect(window.location.pathname).toBe("/sessions/requested-session");
    await userEvent.click(
      screen.getByRole("button", { name: "Record actions" }),
    );
    await waitFor(() => expect(screen.getByRole("menu")).toBeVisible());
    expect(
      screen.queryByRole("menuitem", { name: "Open session" }),
    ).not.toBeInTheDocument();
  } finally {
    globalThis.fetch = originalFetch;
    queryClient.clear();
  }
});

function TopicDestination({
  legacy,
  redirect,
}: {
  legacy: boolean;
  redirect: () => void;
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (legacy) redirect();
  }, [legacy, redirect]);
  return (
    <>
      <ActionsMenu
        type="topic"
        entityId="topic-id"
        onEdit={() => setEditing(true)}
      />
      {editing && <p>Editing canonical topic</p>}
    </>
  );
}

function TopicFixture() {
  const [destination, setDestination] = useState<"legacy" | "canonical" | null>(
    null,
  );
  useEffect(() => {
    const navigate = () => {
      window.history.replaceState({}, "", "/topics/topic-id");
      setDestination("legacy");
    };
    window.addEventListener("mentionClick", navigate);
    return () => window.removeEventListener("mentionClick", navigate);
  }, []);
  return (
    <>
      <ReferenceActions
        type="topic"
        id="topic-id"
        details={{ title: "Calculus", fields: [] }}
      />
      {destination && (
        <TopicDestination
          key={destination}
          legacy={destination === "legacy"}
          redirect={() => {
            window.history.replaceState(
              {},
              "",
              "/subjects/maths/topics/topic-id",
            );
            setDestination("canonical");
          }}
        />
      )}
    </>
  );
}

it("keeps a topic edit open after the legacy route redirects to its canonical subject route", async () => {
  window.history.replaceState({}, "", "/subjects/maths");
  render(
    <ToastProvider>
      <QuickActionsProvider>
        <RecordActionsProvider>
          <TopicFixture />
        </RecordActionsProvider>
      </QuickActionsProvider>
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit topic" }));
  expect(await screen.findByText("Editing canonical topic")).toBeVisible();
  expect(window.location.pathname).toBe("/subjects/maths/topics/topic-id");
});

it.each(["message", "email"] as const)(
  "shows correspondence actions for a %s reference",
  async (type) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["onboarding", "enquiry-source", type, "message-id"],
      null,
    );
    client.setQueryData(["messages", "active-admin-staff"], []);
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <QuickActionsProvider>
            <RecordActionsProvider>
              <ReferenceActions
                type={type}
                id="message-id"
                details={{
                  title: "Hello",
                  fields: [],
                  destination: {
                    kind: type === "email" ? "email" : "messages",
                    id: "thread-id",
                    title: "Hello",
                    query: "",
                  },
                }}
              />
            </RecordActionsProvider>
          </QuickActionsProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "Create task" })).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: type === "email" ? "Reply to email" : "Mark as unread",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: type === "email" ? "Forward email" : "Mark as read",
      }),
    ).toBeVisible();
    if (type === 'email') for (const name of ['Mark as read', 'Move to folder', 'Assign email', 'Delete email']) expect(screen.getByRole('button', { name })).toBeVisible();
    client.clear();
  },
);

it('keeps a requested template insertion until the destination editor initializes', async () => {
  window.history.replaceState({}, '', '/documents/doc-id');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['rich-text-templates', 'list'], [{ id: 'template-id', name: 'Greeting', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dear student' }] }] } }]);
  function DelayedEditor() {
    const [loaded, setLoaded] = useState(false);
    const editor = useRef<ComponentRef<typeof RichTextEditor>>(null);
    return <>
      <RichTextTemplateRecordActions type="document" id="doc-id" config={{ getEditor: () => editor.current?.getEditor() ?? null, getCurrentContent: () => null }} />
      <ReferenceActions type="note" id="doc-id" details={{ title: 'Document', fields: [] }} />
      <button onClick={() => setLoaded(true)}>Load destination editor</button>
      {loaded && <RichTextEditor ref={editor} content={{ type: 'doc', content: [{ type: 'paragraph' }] }} onChange={() => undefined} />}
    </>;
  }
  render(<QueryClientProvider client={client}><ToastProvider><QuickActionsProvider><RecordActionsProvider><DelayedEditor /></RecordActionsProvider></QuickActionsProvider></ToastProvider></QueryClientProvider>);
  await userEvent.click(screen.getByText('Insert template'));
  await userEvent.click(screen.getByRole('button', { name: 'Greeting' }));
  expect(screen.queryByText('Dear student')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Load destination editor' }));
  expect(await screen.findByText('Dear student')).toBeVisible();
  client.clear();
});


it("keeps subject navigation direct and exposes the guarded student-specific removal in its hover", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ title: "Maths", fields: [] }) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const open = jest.fn();
  const remove = jest.fn();
  const latestRemove = jest.fn();
  const actions = [{ id: 'remove-subject', title: 'Remove subject', icon: Minus, action: remove, disabled: true }];
  const fixture = (disabled: boolean) => (
    <QueryClientProvider client={queryClient}><ToastProvider><QuickActionsProvider><RecordActionsProvider>
      <EntityReferenceHovers />
      <EntityActionChip entityType="subject" entityId="maths" label="Maths" onClick={open} hoverActions={actions.map(action => ({ ...action, disabled, action: disabled ? remove : latestRemove }))} />
    </RecordActionsProvider></QuickActionsProvider></ToastProvider></QueryClientProvider>
  );
  try {
    const view = render(fixture(true));
    await userEvent.hover(screen.getByRole('button', { name: 'Maths' }));
    await waitFor(() => expect(screen.getByRole('combobox',{name:'Search menu'})).toHaveFocus());
    expect(await screen.findByRole('option', { name: 'Remove subject' })).toHaveAttribute('aria-disabled', 'true');
    view.rerender(fixture(false));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Remove subject' })).not.toHaveAttribute('aria-disabled', 'true'));
    await userEvent.click(screen.getByRole('option', { name: 'Remove subject' }));
    expect(latestRemove).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Maths' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  } finally { globalThis.fetch = originalFetch; queryClient.clear(); }
});


it("retains locally owned hover actions when reference details cannot load", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const remove = jest.fn();
  try {
    render(<QueryClientProvider client={queryClient}><ToastProvider><QuickActionsProvider><RecordActionsProvider>
      <EntityReferenceHovers />
      <EntityActionChip entityType="subject" entityId="unavailable" label="Maths" hoverActions={[{ id: 'remove', title: 'Remove subject', icon: Minus, action: remove }]} />
    </RecordActionsProvider></QuickActionsProvider></ToastProvider></QueryClientProvider>);
    await userEvent.hover(screen.getByRole('button', { name: 'Maths' }));
    expect(await screen.findByText('Preview unavailable')).toBeVisible();
    await userEvent.click(screen.getByRole('option', { name: 'Remove subject' }));
    expect(remove).toHaveBeenCalledTimes(1);
  } finally { globalThis.fetch = originalFetch; queryClient.clear(); }
});


it("searches preview actions with entity-chip context and invokes the result", async () => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue({
      ok: true,
      json: async () => ({
        title: "Maths session",
        fields: [],
        logged: false,
        actionState: { sessionType: "CLASS" },
      }),
    });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  try {
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <QuickActionsProvider>
            <RecordActionsProvider>
              <EntityReferenceHovers /><Fixture />
            </RecordActionsProvider>
          </QuickActionsProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Log session" });
    expect(screen.getByRole("combobox", {name:"Search menu"})).toBeVisible();
    expect(screen.queryByRole("button", {name:"Search actions"})).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Maths session" }),
    ).toHaveAttribute("data-type", "session");
    await userEvent.hover(screen.getByRole('button', {name:'Maths session'}));
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(screen.getAllByRole('dialog', {name:'Session preview'})).toHaveLength(1);
    await userEvent.type(
      screen.getByRole("combobox", { name: "Search menu" }),
      "log session",
    );
    expect(screen.getByRole("option", { name: "Log session" })).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Copy ID" }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(
      await screen.findByText("The requested session log opened"),
    ).toBeVisible();
  } finally {
    globalThis.fetch = originalFetch;
    client.clear();
  }
});


it("preserves contextual entity chips and destructive styling in both empty and filtered hover actions", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>({title:'Alex Student',fields:[]})});
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const change = jest.fn(), remove = jest.fn();
  try {
    render(<QueryClientProvider client={client}><ToastProvider><QuickActionsProvider><RecordActionsProvider>
      <EntityReferencePreview type="student" id="alex" contextualActions={classStudentReferenceActions({id:'alex',label:'Alex Student'},{id:'maths',label:'Maths class'},{change,remove})} />
    </RecordActionsProvider></QuickActionsProvider></ToastProvider></QueryClientProvider>);
    const changeOption = await screen.findByRole('option',{name:'Change Alex Student to another class (Maths class)'});
    expect(changeOption.querySelector('[data-action-context][data-type="student"]')).toHaveTextContent('Alex Student');
    expect(changeOption.querySelector('[data-action-context][data-type="class"]')).toHaveTextContent('Maths class');
    expect(screen.getByRole('option',{name:'Remove Alex Student from class (Maths class)'})).toHaveClass('text-destructive');
    await userEvent.type(screen.getByRole('combobox',{name:'Search menu'}),'another class');
    expect(screen.getByRole('option',{name:'Change Alex Student to another class (Maths class)'}).querySelector('[data-action-context][data-type="class"]')).toHaveTextContent('Maths class');
    await userEvent.keyboard('{Enter}');
    expect(change).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  } finally {globalThis.fetch=originalFetch;client.clear();}
});

it('preserves keyboard resize focus when a layout change brings a chip under the pointer', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>({title:'Maths',fields:[]})});
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  try {
    render(<QueryClientProvider client={client}><ToastProvider><QuickActionsProvider><RecordActionsProvider>
      <EntityReferenceHovers />
      <div role="separator" tabIndex={0} aria-label="Resize panel" />
      <EntityActionChip entityType="subject" entityId="maths" label="Maths" />
    </RecordActionsProvider></QuickActionsProvider></ToastProvider></QueryClientProvider>);
    const divider=screen.getByRole('separator',{name:'Resize panel'});
    divider.focus();
    await userEvent.hover(screen.getByRole('button',{name:'Maths'}));
    await screen.findByRole('combobox',{name:'Search menu'});
    expect(divider).toHaveFocus();
  } finally {
    globalThis.fetch=originalFetch;
    client.clear();
  }
});

it("sets a task property inside the originating preview without opening the task", async () => {
  window.history.replaceState({}, "", "/tasks");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ title: "Follow up", fields: [] }),
  });
  const read = jest.mocked(workItemApi.readWorkItem)
    .mockResolvedValue({ record: { estimate: 1 }, user_id: "staff", conflicts: [] });
  const patch = jest.mocked(workItemApi.patchWorkItem)
    .mockResolvedValue({ record: { estimate: 3 }, user_id: "staff", conflicts: [] });
  const queryClient = new QueryClient();
  const geometry = jest.spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  try {
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <QuickActionsProvider>
            <RecordActionsProvider>
              <EntityReferencePreview type="task" id="requested-task" />
            </RecordActionsProvider>
          </QuickActionsProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    const estimate = await screen.findByRole("option", { name: "Set estimate" });
    const remove = screen.getByRole("option", { name: "Delete task" });
    expect(estimate.querySelector("svg.lucide-gauge")).toBeInTheDocument();
    expect(estimate.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByRole("option", { name: "Set due date" }));
    expect(screen.getByRole("button", { name: "Back to actions" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Search menu" })).toHaveFocus());
    await userEvent.click(screen.getByRole("option", { name: "Set estimate" }));
    await userEvent.click(await screen.findByRole("option", { name: "M" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith(
      "task", "requested-task", { estimate: 3 }, { estimate: 1 }, expect.any(String),
    ));
    expect(window.location.pathname).toBe("/tasks");
  } finally {
    read.mockReset();
    patch.mockReset();
    geometry.mockRestore();
    globalThis.fetch = originalFetch;
    queryClient.clear();
  }
});

function OpenedQuickAction() {
  const { editSessionId, emailRecipient } = useQuickActions();
  return <output>{editSessionId ?? emailRecipient}</output>;
}

it.each(["student", "staff", "parent"])("composes email to the %s on the current page", async (type) => {
  window.history.replaceState({}, "", "/classes/current-class");
  render(
    <ToastProvider><QuickActionsProvider>
      <ReferenceActions type={type} id="person" details={{
        title: "Example Person",
        fields: [],
        actionState: { personEmail: "person@example.test" },
      }} />
      <OpenedQuickAction />
    </QuickActionsProvider></ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /^Email$/ }));
  expect(screen.getByText("person@example.test")).toBeVisible();
  expect(window.location.pathname).toBe("/classes/current-class");
});

it("edits a session from its reference without navigating", async () => {
  window.history.replaceState({}, "", "/classes/current-class");
  render(
    <ToastProvider><QuickActionsProvider>
      <ReferenceActions type="session" id="requested-session" details={{
        title: "Maths session",
        fields: [],
      }} />
      <OpenedQuickAction />
    </QuickActionsProvider></ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
  expect(screen.getByText("requested-session")).toBeVisible();
  expect(window.location.pathname).toBe("/classes/current-class");
});

it("keeps grouped actions within the hover surface when choosing a submenu action", async () => {
  const run = jest.fn();
  render(<div data-entity-reference-preview>
    <ReferenceActionList actions={[{ id: "lesson", title: "Book lesson", group: "Book meeting", icon: Minus, action: run }]} />
  </div>);
  await userEvent.click(screen.getByRole("button", { name: "Book meeting" }));
  const item = screen.getByRole("button", { name: "Book lesson" });
  expect(item.closest("[data-entity-reference-preview]")).not.toBeNull();
  await userEvent.click(item);
  expect(run).toHaveBeenCalledTimes(1);
});
