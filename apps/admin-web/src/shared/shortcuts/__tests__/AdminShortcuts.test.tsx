import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  Form,
  EntityCollection,
  DataTableToolbar,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@altitutor/ui";
import { TaskStatusField } from "@/features/tasks/components/fields/TaskStatusField";
import type { TaskFormData } from "@/features/tasks/types";
import { TopicsHierarchy } from "@/features/topics/components/TopicsHierarchy";
import type { Tables } from "@altitutor/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminShortcuts } from "../AdminShortcuts";
import { ShortcutKeys } from "../ShortcutKeys";
import { matchShortcut } from "../registry";
import { AdminPageActionButton } from "@/shared/components/admin-page-action-button";
import { paneRequestEvent, type PaneRequest } from "@/shared/components/pane-workspace/pane-routing";

const openTab = jest.fn();
const togglePanel = jest.fn();
const toggleSidebar = jest.fn();
const togglePalette = jest.fn();
const createTask = jest.fn();
const createIssue = jest.fn();
const createProject = jest.fn();
const toggleMobile = jest.fn();
let mobileOpen = false;
let kind = "task";
let expanded = true;
jest.mock("@/shared/contexts/AccessoryPanelContext", () => ({
  useAccessoryPanel: () => ({
    openTab,
    toggle: togglePanel,
    expanded,
    activeKey: "active",
    tabs: [{ key: "active", kind, title: "Current" }],
  }),
  accessoryFamily: (value: string) =>
    ({
      task: "tasks",
      issue: "issues",
      project: "projects",
      document: "documents",
    })[value] ?? value,
}));
jest.mock("@/shared/contexts/AdminShellContext", () => ({
  useAdminShell: () => ({ toggleSidebar }),
}));
jest.mock("@/shared/contexts/CommandPaletteContext", () => ({
  useCommandPalette: () => ({
    toggle: togglePalette,
    close: jest.fn(),
    isOpen: false,
  }),
}));
jest.mock("@/shared/contexts/MobileMenuContext", () => ({
  useMobileMenu: () => ({ toggle: toggleMobile, isOpen: mobileOpen }),
}));
jest.mock("@/shared/contexts/QuickActionsContext", () => ({
  useQuickActions: () => ({
    openCreateTaskDialog: createTask,
    openCreateIssueDialog: createIssue,
    openCreateProjectDialog: createProject,
  }),
}));
jest.mock("../NewDocumentDialog", () => ({
  NewDocumentDialog: ({ open }: { open: boolean }) =>
    open ? <div>New document dialog</div> : null,
}));
beforeEach(() => {
  Element.prototype.scrollIntoView = jest.fn();
  jest.clearAllMocks();
  jest
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  mobileOpen = false;
  kind = "task";
  expanded = true;
  window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() });
});
function press(code: string, extra = {}) {
  fireEvent.keyDown(window, { code, key: code, altKey: true, ...extra });
}
it.each(["messages", "tasks", "issues", "documents", "projects"] as const)(
  "does not open removed %s collection shortcuts from an editable field",
  (kind) => {
    render(
      <AdminShortcuts>
        <input aria-label="Editor" />
      </AdminShortcuts>,
    );
    screen.getByLabelText("Editor").focus();
    const codes = {
      messages: "KeyM",
      tasks: "KeyT",
      issues: "KeyI",
      documents: "KeyD",
      projects: "KeyP",
    };
    fireEvent.keyDown(screen.getByLabelText("Editor"), {
      code: codes[kind],
      altKey: true,
    });
    expect(openTab).not.toHaveBeenCalled();
  },
);
it.each([["c", "/sessions"], ["f", "/subjects"]])(
  "navigates the active pane with G then %s",
  (key, href) => {
    render(<AdminShortcuts>Content</AdminShortcuts>);
    const navigate = jest.fn((event: Event) => event.preventDefault());
    window.addEventListener(paneRequestEvent, navigate, { once: true });
    try {
      fireEvent.keyDown(window, { key: "g" });
      fireEvent.keyDown(window, { key });
      expect(navigate).toHaveBeenCalledTimes(1);
      const request = navigate.mock.calls[0][0] as CustomEvent<PaneRequest>;
      expect(request.detail).toMatchObject({ action: "navigate", href });
    } finally {
      window.removeEventListener(paneRequestEvent, navigate);
    }
  },
);
it.each([true, false])("opens Messages in a new pane with Shift at the start of the sequence: %s", (shiftOnPrefix) => {
  render(<AdminShortcuts>Content</AdminShortcuts>);
  const open = jest.fn((event: Event) => event.preventDefault());
  window.addEventListener(paneRequestEvent, open, { once: true });
  try {
    fireEvent.keyDown(window, { key: shiftOnPrefix ? "G" : "g", shiftKey: shiftOnPrefix });
    if (!shiftOnPrefix) fireEvent.keyDown(window, { key: "Shift", shiftKey: true });
    fireEvent.keyDown(window, { key: shiftOnPrefix ? "m" : "M", shiftKey: !shiftOnPrefix });
    expect(open).toHaveBeenCalledTimes(1);
    const request = open.mock.calls[0][0] as CustomEvent<PaneRequest>;
    expect(request.detail).toMatchObject({ action: "open", href: "/messages" });
  } finally {
    window.removeEventListener(paneRequestEvent, open);
  }
});
it("uses C only for a page action that opts into creation", () => {
  const exportContacts = jest.fn();
  const create = jest.fn();
  render(
    <AdminShortcuts>
      <AdminPageActionButton label="Export VCF" icon={null} onClick={exportContacts} />
      <AdminPageActionButton label="Create student" icon={null} onClick={create} createShortcut />
    </AdminShortcuts>,
  );
  fireEvent.keyDown(window, { key: "c" });
  expect(create).toHaveBeenCalledTimes(1);
  expect(exportContacts).not.toHaveBeenCalled();
});
it("supports Mac Option symbols, Cmd/Ctrl K, and panel toggles", () => {
  render(<AdminShortcuts>Content</AdminShortcuts>);
  press("KeyK", { key: "˚" });
  press("KeyK", { altKey: false, metaKey: true });
  press("KeyK", { altKey: false, ctrlKey: true });
  expect(togglePalette).toHaveBeenCalledTimes(3);
  press("BracketRight", { altKey: false, key: "]" });
  press("BracketLeft", { altKey: false, key: "[" });
  expect(togglePanel).toHaveBeenCalledTimes(1);
  expect(toggleSidebar).toHaveBeenCalledTimes(1);
});
it.each(["task", "issue", "project", "document"])(
  "creates for the active %s detail tab",
  (value) => {
    kind = value;
    render(<AdminShortcuts>Content</AdminShortcuts>);
    press("KeyN");
    if (value === "document")
      expect(screen.getByText("New document dialog")).toBeInTheDocument();
    else
      expect(
        { task: createTask, issue: createIssue, project: createProject }[value],
      ).toHaveBeenCalledTimes(1);
  },
);
it("does not create in a collapsed panel or repeat actions while a key is held", () => {
  expanded = false;
  render(<AdminShortcuts>Content</AdminShortcuts>);
  press("KeyN");
  press("KeyT", { repeat: true });
  expect(createTask).not.toHaveBeenCalled();
  expect(openTab).not.toHaveBeenCalled();
});
it("focuses only the active tab search, skipping hidden preserved tabs", () => {
  render(
    <AdminShortcuts>
      <div hidden>
        <input placeholder="Search hidden" />
      </div>
      <div id="accessory-content-active">
        <input placeholder="Search tasks" />
      </div>
    </AdminShortcuts>,
  );
  const input = screen.getByPlaceholderText("Search tasks");
  jest
    .spyOn(input, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  press("KeyF");
  expect(input).toHaveFocus();
});
it("shows modifier hints while Alt is held and clears them on release or blur", () => {
  render(
    <AdminShortcuts>
      <ShortcutKeys id="palette" />
    </AdminShortcuts>,
  );
  expect(screen.queryByText("K")).toBeNull();
  press("AltLeft");
  expect(screen.getByText("K")).toBeInTheDocument();
  fireEvent.keyUp(window, { key: "Alt", altKey: false });
  expect(screen.queryByText("K")).toBeNull();
  press("AltLeft");
  fireEvent.blur(window);
  expect(screen.queryByText("K")).toBeNull();
});
it("leaves non-palette dialogs and composition to their local controls", () => {
  render(
    <AdminShortcuts>
      <div role="dialog">Dialog</div>
    </AdminShortcuts>,
  );
  press("KeyT");
  expect(openTab).not.toHaveBeenCalled();
  expect(
    matchShortcut(
      new KeyboardEvent("keydown", {
        code: "KeyT",
        altKey: true,
        isComposing: true,
      }),
    ),
  ).toBeUndefined();
});

it("accepts Mac Option even when the browser also reports AltGraph", () => {
  render(<AdminShortcuts>Content</AdminShortcuts>);
  const event = new KeyboardEvent("keydown", {
    code: "KeyK",
    key: "˚",
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, "getModifierState", {
    value: (modifier: string) => modifier === "AltGraph",
  });
  fireEvent(window, event);
  expect(togglePalette).toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(true);
});
it("handles app shortcuts before an editor consumes its key events", () => {
  render(
    <AdminShortcuts>
      <input
        aria-label="Editor"
        onKeyDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      />
    </AdminShortcuts>,
  );
  fireEvent.keyDown(screen.getByLabelText("Editor"), {
    code: "KeyK",
    key: "˚",
    altKey: true,
  });
  expect(togglePalette).toHaveBeenCalled();
});
it.each([
  ["˚", "palette"],
  ["˜", "new"],
  ["ƒ", "search"],
])("recognises Option %s without a physical code", (key, id) => {
  expect(
    matchShortcut(new KeyboardEvent("keydown", { key, altKey: true })),
  ).toBe(id);
});
it("labels the modifier as Option on Mac and Alt on Windows", () => {
  const platform = jest
    .spyOn(navigator, "platform", "get")
    .mockReturnValue("MacIntel");
  const view = render(<ShortcutKeys id="palette" always />);
  expect(screen.getByLabelText("Option+K")).toBeInTheDocument();
  platform.mockReturnValue("Win32");
  view.rerender(<ShortcutKeys id="palette" always />);
  expect(screen.getByLabelText("Alt+K")).toBeInTheDocument();
  platform.mockRestore();
});
it("ignores the closed mobile palette dialog preserved on desktop", () => {
  render(
    <AdminShortcuts>
      <div role="dialog" aria-hidden="true">
        Closed mobile palette
      </div>
    </AdminShortcuts>,
  );
  press("KeyK");
  expect(togglePalette).toHaveBeenCalled();
});

afterEach(() => jest.restoreAllMocks());

const pushPage = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushPage }),
  usePathname: () => "/tasks",
}));
it("navigates with G then T, cancels with Escape, and never navigates while typing", () => {
  render(
    <AdminShortcuts>
      <input aria-label="Title" />
    </AdminShortcuts>,
  );
  fireEvent.keyDown(window, { key: "g" });
  fireEvent.keyUp(window, { key: "g" });
  fireEvent.keyDown(window, { key: "t" });
  expect(pushPage).toHaveBeenCalledWith("/tasks");
  pushPage.mockClear();
  fireEvent.keyDown(window, { key: "g" });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.keyDown(window, { key: "t" });
  expect(pushPage).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "g" });
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "t" });
  expect(pushPage).not.toHaveBeenCalled();
});

it("uses the existing status field picker in the focused editor and leaves its search text alone", () => {
  global.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <StatusEditor />
      </main>
    </AdminShortcuts>,
  );
  fireEvent.keyDown(window, { key: "s" });
  expect(screen.getByRole("combobox")).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "s" });
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});
function StatusEditor() {
  const form = useForm<TaskFormData>({
    defaultValues: { status: "todo", priority: 0 },
  });
  return (
    <Form {...form}>
      <TaskStatusField form={form} />
    </Form>
  );
}

it("lets an open menu search with C instead of creating a task", () => {
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Copy link</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </main>
    </AdminShortcuts>,
  );
  fireEvent.keyDown(screen.getByRole("menu"), { key: "c" });
  expect(createTask).not.toHaveBeenCalled();
  expect(screen.getByPlaceholderText("Search menu…")).toBeInTheDocument();
});
it("moves among visible subject topics with J and K and opens the focused topic with Enter", () => {
  const open = jest.fn();
  const topic = (id: string, name: string, index: number): Tables<"topics"> => ({
    id, name, index, code: String(index), subject_id: "subject", parent_id: null,
    created_at: null, created_by: null, updated_at: null, deleted_at: null, deleted_by: null,
  });
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <TopicsHierarchy subjectId="subject" allTopics={[topic("first", "First topic", 1), topic("second", "Second topic", 2)]} onTopicClick={open} />
      </main>
    </AdminShortcuts>,
  );

  const first = screen.getByRole("button", { name: "1 First topic" });
  const second = screen.getByRole("button", { name: "2 Second topic" });
  fireEvent.keyDown(document.body, { key: "j" });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: "j" });
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, { key: "k" });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: "Enter" });
  expect(open).toHaveBeenCalledWith("first");
});
it("leaves Enter on nested list action buttons alone", () => {
  const open = jest.fn();
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <div data-shortcut-list-item onClick={open}>
          <button>Mark unread</button>
        </div>
      </main>
    </AdminShortcuts>,
  );
  const action = screen.getByRole("button", { name: "Mark unread" });
  action.focus();
  expect(fireEvent.keyDown(action, { key: "Enter" })).toBe(true);
  expect(open).not.toHaveBeenCalled();
});
it("searches the focused primary pane while an accessory tab is open", () => {
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <input placeholder="Primary search" />
      </main>
      <div data-accessory-tab="active" id="accessory-content-active">
        <input placeholder="Accessory search" />
      </div>
    </AdminShortcuts>,
  );
  const primary = screen.getByPlaceholderText("Primary search");
  primary.focus();
  fireEvent.keyDown(primary, { key: "f", code: "KeyF", altKey: true });
  expect(primary).toHaveFocus();
});

it("reveals a closed conversation search in the focused pane with Alt F", () => {
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <ConversationSearch />
      </main>
    </AdminShortcuts>,
  );
  fireEvent.keyDown(window, { key: "f", code: "KeyF", altKey: true });
  expect(screen.getByPlaceholderText("Search this conversation")).toHaveFocus();
});
function ConversationSearch() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-shortcut-search onClick={() => setOpen(true)}>
        Search
      </button>
      {open && (
        <input autoFocus type="search" placeholder="Search this conversation" />
      )}
    </>
  );
}

it("shows view hints only while their bare-number shortcut can run", async () => {
  window.matchMedia = jest
    .fn()
    .mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
  global.structuredClone = <T,>(value: T): T =>
    JSON.parse(JSON.stringify(value)) as T;
  const apply = jest.fn();
  window.matchMedia = jest.fn().mockReturnValue({
    matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
  });
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <input aria-label="Typing" />
        <DataTableToolbar
          state={{
            search: "",
            filters: {},
            sortBy: null,
            sortDirection: "asc",
            groupBy: null,
            visibleColumns: [],
            page: 1,
            pageSize: 50,
          }}
          quickFilters={[
            {
              id: "builtin:all",
              name: "All sessions",
              target_entity: "sessions",
              user_id: null,
              config: {},
              created_at: "",
              updated_at: "",
            },
          ]}
          onSearchChange={jest.fn()}
          onFiltersChange={jest.fn()}
          onSortChange={jest.fn()}
          onGroupByChange={jest.fn()}
          onVisibleColumnsChange={jest.fn()}
          onQuickFilterApply={apply}
          onReset={jest.fn()}
          filterDefinitions={[]}
        />
      </main>
    </AdminShortcuts>,
  );
  expect(screen.getByLabelText("1")).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "g" });
  expect(screen.queryByLabelText("1")).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: "1" });
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByLabelText("1")).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Alt", altKey: true });
  expect(screen.queryByLabelText("1")).not.toBeInTheDocument();
  fireEvent.keyUp(window, { key: "Alt", altKey: false });
  expect(screen.getByLabelText("1")).toBeInTheDocument();
  fireEvent.focusIn(screen.getByLabelText("Typing"));
  expect(screen.queryByLabelText("1")).not.toBeInTheDocument();
  fireEvent.focusOut(screen.getByLabelText("Typing"), {relatedTarget: null});
  fireEvent.keyDown(document.body, { key: "1" });
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
});


it("closes the mobile sidebar with the same bracket shortcut while its dialog is open", () => {
  window.matchMedia = jest.fn().mockReturnValue({matches:true});
  const view = render(<AdminShortcuts>Page</AdminShortcuts>);
  fireEvent.keyDown(window, {key:'[',code:'BracketLeft'});
  expect(toggleMobile).toHaveBeenCalledTimes(1);
  mobileOpen = true;
  view.rerender(<AdminShortcuts><div role="dialog" id="admin-mobile-sidebar">Navigation</div></AdminShortcuts>);
  fireEvent.keyDown(window, {key:'[',code:'BracketLeft'});
  expect(toggleMobile).toHaveBeenCalledTimes(2);
});


it('uses clicked accessory content for fields and lets a hovered primary record override it', async () => {
  const right=jest.fn(), apply=jest.fn().mockResolvedValue(undefined);
  render(<AdminShortcuts><main data-admin-main><EntityCollection items={[{id:'one'}]} getItemId={item=>item.id} renderName={()=>'Primary task'} rightPills={[]} keyboardActions={[{key:'s',label:'Status',options:[{value:'done',label:'Done'}],apply}]} hideToolbar /></main><aside data-accessory-tab="active"><span>Right content</span><div data-shortcut-field="s"><button onClick={right}>Right status</button></div></aside></AdminShortcuts>);
  fireEvent.pointerDown(screen.getByText('Right content'));
  fireEvent.keyDown(document.body,{key:'s'});
  expect(right).toHaveBeenCalledTimes(1);
  fireEvent.mouseEnter(screen.getByText('Primary task').closest('[data-keyboard-record]')!);
  fireEvent.keyDown(document.body,{key:'s'});
  fireEvent.click(screen.getByRole('option',{name:/Done/}));
  await waitFor(()=>expect(apply).toHaveBeenCalledWith({id:'one'},'done'));
  expect(right).toHaveBeenCalledTimes(1);
});

it("uses contextual actions on the keyboard-selected record without a menu button", () => {
  const first = jest.fn((event: React.MouseEvent) => event.preventDefault());
  const second = jest.fn((event: React.MouseEvent) => event.preventDefault());
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <div role="button" tabIndex={-1} data-shortcut-list-item data-record-type="task" data-record-id="first" onContextMenu={first}>First task</div>
        <div role="button" tabIndex={-1} data-shortcut-list-item data-record-type="task" data-record-id="second" onContextMenu={second}>Second task</div>
      </main>
    </AdminShortcuts>,
  );
  fireEvent.pointerOver(screen.getByRole("button", { name: "First task" }));
  fireEvent.keyDown(document.body, { key: "j" });
  fireEvent.keyDown(document.activeElement!, { key: "j" });
  expect(screen.getByRole("button", { name: "Second task" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "m" });

  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});

it("opens the hovered student menu instead of the pane header menu", () => {
  const headerMenu = jest.fn();
  const rowMenu = jest.fn();
  render(
    <AdminShortcuts>
      <main data-admin-main>
        <header data-admin-page-header>
          <button data-shortcut-menu onClick={headerMenu}>Page actions</button>
        </header>
        <div data-record-type="student" data-record-id="first">
          <span>First student</span>
          <button data-shortcut-menu>First student actions</button>
        </div>
        <div data-record-type="student" data-record-id="second">
          <span>Second student</span>
          <button data-shortcut-menu onClick={rowMenu}>Second student actions</button>
        </div>
      </main>
    </AdminShortcuts>,
  );

  fireEvent.pointerOver(screen.getByText("Second student"));
  fireEvent.keyDown(window, { key: "m" });

  expect(rowMenu).toHaveBeenCalledTimes(1);
  expect(headerMenu).not.toHaveBeenCalled();
});

it("routes M to a record in a second pane dialog and leaves the open menu in control", () => {
  render(
    <AdminShortcuts>
      <section role="dialog" aria-label="First pane dialog">First pane</section>
      <section role="dialog" aria-label="Second pane dialog">
        <div data-shortcut-record>
          <span>Second pane record</span>
          <DropdownMenu>
            <DropdownMenuTrigger data-shortcut-menu>Record menu</DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem>Move record</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </div>
      </section>
    </AdminShortcuts>,
  );

  fireEvent.pointerOver(screen.getByText("Second pane record"));
  fireEvent.keyDown(window, { key: "m" });
  const menu = screen.getByRole("menu");
  fireEvent.keyDown(menu, { key: "m" });

  expect(screen.getByRole("combobox", { name: "Search menu" })).toHaveValue("m");
});

it('opens contextual menus and custom filters from the focused right pane', () => {
  const filter=jest.fn();
  render(<AdminShortcuts><main data-admin-main><button data-shortcut-menu>Left menu</button></main><aside data-accessory-tab="active"><DropdownMenu><DropdownMenuTrigger data-shortcut-menu>Right menu</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Right action</DropdownMenuItem></DropdownMenuContent></DropdownMenu><button data-shortcut-filter onClick={filter}>Right filter</button></aside></AdminShortcuts>);
  screen.getByRole('button',{name:'Right menu'}).focus();
  fireEvent.keyDown(document.activeElement!,{key:'m'});
  expect(screen.getByRole('menuitem',{name:'Right action'})).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('menu'),{key:'Escape'});
  screen.getByRole('button',{name:'Right filter'}).focus();
  fireEvent.keyDown(document.activeElement!,{key:'f'});
  expect(filter).toHaveBeenCalledTimes(1);
});

it("releases plain text and contenteditable focus on Escape", () => {
  render(<AdminShortcuts>
    <input aria-label="Text editor" />
    <div role="textbox" aria-label="Rich text editor" contentEditable tabIndex={0} />
  </AdminShortcuts>);
  for (const name of ["Text editor", "Rich text editor"]) {
    const editor = screen.getByRole("textbox", { name });
    editor.focus();
    expect(editor).toHaveFocus();
    fireEvent.keyDown(editor, { key: "Escape" });
    expect(editor).not.toHaveFocus();
  }
});


it("lets an active dialog handle Escape before the global text shortcut", () => {
  const dialogKeyDown = jest.fn();
  render(<AdminShortcuts>
    <div role="dialog" aria-label="Editor dialog" onKeyDown={dialogKeyDown}>
      <input aria-label="Dialog text" />
    </div>
  </AdminShortcuts>);
  const field = screen.getByRole("textbox", { name: "Dialog text" });
  field.focus();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(dialogKeyDown).toHaveBeenCalledTimes(1);
  expect(field).toHaveFocus();
});

it("lets an inline editor consume Escape before the global blur fallback", () => {
  const cancel = jest.fn();
  render(<AdminShortcuts>
    <input aria-label="Inline editor" onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    }} />
  </AdminShortcuts>);
  const field = screen.getByRole("textbox", { name: "Inline editor" });
  field.focus();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(field).toHaveFocus();
});
