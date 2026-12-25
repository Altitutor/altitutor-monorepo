import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { Script } from "node:vm";
import { JsxEmit, ModuleKind, transpileModule } from "typescript";

type Element = { type: unknown; props: Record<string, unknown> };

function renderStudyOrb(initialDetails?: string, unfinishedAttempt = false, platform = "android") {
  const slots: { current: unknown }[] = [];
  let hookIndex = 0;
  let details = initialDetails;
  const requests: ReturnType<typeof Promise.withResolvers<{ id: string }>>[] = [];
  const replacements: { params: { details: string } }[] = [];
  let appliedReplacements = 0;
  let replacementFailure: Error | undefined;
  const expansionRequests: string[] = [];
  const destinations: unknown[] = [];
  const prompts: { text: string; onPress: () => void }[][] = [];
  let active = unfinishedAttempt
    ? { kind: "practice", attemptId: "old-attempt", label: "Practice" }
    : null;
  const jsx = (type: unknown, props: Element["props"]): Element => ({ type, props });
  const hookSlot = (value: unknown) => {
    const index = hookIndex++;
    return (slots[index] ??= { current: value });
  };
  const mocks: Record<string, unknown> = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useState: (value: unknown) => {
        const slot = hookSlot(value);
        return [slot.current, (next: unknown) => { slot.current = next; }];
      },
      useRef: hookSlot,
      useCallback: (callback: unknown) => callback,
    },
    "react-native": {
      Alert: { alert: (_title: string, _message: string, buttons: typeof prompts[number]) => prompts.push(buttons) },
    },
    "@tanstack/react-query": {
      useQuery: () => ({}),
      useQueryClient: () => ({ invalidateQueries: async () => undefined, setQueryData: () => undefined }),
    },
    "expo-router": {
      useFocusEffect: () => undefined,
      useRoute: () => ({ name: "study-orb", params: { details } }),
      useLocalSearchParams: () => ({
        details: details == null ? undefined : decodeURIComponent(details),
      }),
      useRouter: () => ({
        replace: (href: { params: { details: string } }) => {
          if (replacementFailure) {
            const error = replacementFailure;
            replacementFailure = undefined;
            throw error;
          }
          replacements.push(href);
        },
      }),
    },
    "expo-router/stack": { Stack: { Screen: "StackScreen", Toolbar: { Button: "ToolbarButton" } } },
    "@/components/ui": { Action: "Action", Failure: "Failure", useColors: () => ({}) },
    "@/features/study-plan/components/study-orb": {
      useStudyCompanion: () => ({
        query: { data: { today: "2026-12-25", tasks: [] } },
        next: { taskType: "practice", launchConfig: { section: "VR" } },
      }),
    },
    "@/features/study-plan/components/study-calendar": {},
    "@/features/study-plan/components/study-goal": {},
    "@/features/settings/open-web-settings": {},
    "@/lib/haptics": { withHaptic: (press: unknown) => press },
    "@/features/navigation/sheet-diagnostics-client": {
      sheetDiagnostics: {
        requestFullHeight: (route: string, update: () => void) => {
          expansionRequests.push(route);
          update();
        },
      },
    },
    "@/features/navigation/use-open-screen": {
      useOpenScreen: () => (href: unknown) => destinations.push(href),
    },
    "@/lib/api": {
      api: (path: string, options: { method: string }) => {
        if (path === "/exam-attempts/active") return Promise.resolve({ active });
        if (path === "/exam-attempts/discard") {
          assert.equal(options.method, "POST");
          active = null;
          return Promise.resolve();
        }
        assert.equal(path, "/practice-sessions");
        assert.equal(options.method, "POST");
        const response = Promise.withResolvers<{ id: string }>();
        requests.push(response);
        return response.promise;
      },
    },
  };
  const load = (path: string) => {
    const module = { exports: {} as Record<string, unknown> };
    const { outputText } = transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX },
    });
    const instantiate = new Script(`(function(require,module,exports,process){${outputText}\n})`, { filename: path }).runInThisContext();
    instantiate((name: string) => {
      if (name in mocks) return mocks[name];
      assert.ok(name.startsWith("@/"), `Unexpected import: ${name}`);
      const path = `src/${name.slice(2)}`;
      return load(existsSync(`${path}.ts`) ? `${path}.ts` : `${path}.tsx`);
    }, module, module.exports, { env: { EXPO_OS: platform } });
    return module.exports;
  };
  const screen = load("src/app/study-orb.tsx").default as () => Element;
  function find(node: unknown, matches: (element: Element) => boolean): Element | undefined {
    if (Array.isArray(node)) {
      for (const child of node) {
        const result = find(child, matches);
        if (result) return result;
      }
    } else if (node && typeof node === "object" && "props" in node) {
      const element = node as Element;
      if (matches(element)) return element;
      return find(element.props.children, matches);
    }
    return undefined;
  }
  const render = () => {
    hookIndex = 0;
    return screen();
  };
  const button = (title: string) =>
    find(render(), (element) => element.type === "Action" && element.props.title === title);
  const failure = () => find(render(), (element) => element.type === "Failure");
  const applyReplacement = () => {
    // Expo Router drains its queue after replace() has returned.
    const replacement = replacements[appliedReplacements++];
    assert.ok(replacement);
    details = replacement.params.details;
    slots.length = 0;
  };
  return {
    button, failure, requests, replacements, destinations, prompts, expansionRequests,
    applyReplacement,
    rejectNextReplacement: (error: Error) => { replacementFailure = error; },
  };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("a pending Study launch blocks replacement and reentry, then failure permits expansion and retry", async () => {
  const screen = renderStudyOrb();
  const start = screen.button("Start activity")?.props.onPress as () => void;
  const expand = screen.button("View study plan")?.props.onPress as () => void;
  start();
  expand();
  start();
  await settle();

  assert.equal(screen.replacements.length, 0);
  assert.deepEqual(screen.expansionRequests, []);
  assert.equal(screen.requests.length, 1);
  assert.equal(screen.button("Opening…")?.props.disabled, true);
  assert.equal(screen.button("View study plan")?.props.disabled, true);
  assert.deepEqual(screen.destinations, []);

  const error = new Error("Synthetic activity request failed");
  screen.requests[0].reject(error);
  await settle();
  assert.equal(screen.failure()?.props.error, error);
  assert.equal(screen.button("View study plan")?.props.disabled, false);
  (screen.button("View study plan")?.props.onPress as () => void)();
  assert.equal(screen.replacements.length, 1);
  screen.applyReplacement();
  assert.equal(screen.button("View study plan"), undefined);
  (screen.button("Start activity")?.props.onPress as () => void)();
  await settle();
  assert.equal(screen.requests.length, 2);
  screen.requests[1].resolve({ id: "synthetic-attempt" });
  await settle();
  assert.deepEqual(screen.destinations, [
    { pathname: "/exam-start", params: { id: "synthetic-attempt", kind: "practice", taskId: undefined } },
  ]);
});

test("a queued Study replacement blocks launch until the new sheet mounts", async () => {
  const screen = renderStudyOrb();
  const start = screen.button("Start activity")?.props.onPress as () => void;
  const expand = screen.button("View study plan")?.props.onPress as () => void;
  expand();
  start();
  expand();
  await settle();

  assert.equal(screen.requests.length, 0);
  assert.equal(screen.replacements.length, 1);
  assert.deepEqual(screen.expansionRequests, ["study-orb"]);
  assert.equal(screen.button("Start activity")?.props.disabled, true);
  assert.equal(screen.button("View study plan")?.props.disabled, true);

  screen.applyReplacement();
  assert.equal(screen.button("View study plan"), undefined);
  assert.equal(screen.button("Start activity")?.props.disabled, false);
  start();
  (screen.button("Start activity")?.props.onPress as () => void)();
  await settle();
  assert.equal(screen.requests.length, 1);
  screen.requests[0].resolve({ id: "synthetic-attempt" });
  await settle();
  assert.deepEqual(screen.destinations, [
    { pathname: "/exam-start", params: { id: "synthetic-attempt", kind: "practice", taskId: undefined } },
  ]);
});

test("a failed replacement releases both Study actions and permits a retry", () => {
  const screen = renderStudyOrb();
  const error = new Error("Synthetic replacement failed");
  screen.rejectNextReplacement(error);
  (screen.button("View study plan")?.props.onPress as () => void)();
  assert.equal(screen.failure()?.props.error, error);
  assert.equal(screen.button("Start activity")?.props.disabled, false);
  assert.equal(screen.button("View study plan")?.props.disabled, false);

  (screen.button("View study plan")?.props.onPress as () => void)();
  assert.equal(screen.replacements.length, 1);
  assert.equal(screen.failure(), undefined);
  screen.applyReplacement();
  assert.equal(screen.button("Start activity")?.props.disabled, false);
});

test("iOS can still expand the same Study sheet while an activity is pending", async () => {
  const screen = renderStudyOrb(undefined, false, "ios");
  (screen.button("Start activity")?.props.onPress as () => void)();
  (screen.button("View study plan")?.props.onPress as () => void)();
  await settle();
  assert.equal(screen.replacements.length, 0);
  assert.equal(screen.button("View study plan"), undefined);
  assert.equal(screen.requests.length, 1);
  screen.requests[0].resolve({ id: "synthetic-attempt" });
  await settle();
  assert.equal(screen.destinations.length, 1);
});

test("the Study screen uses the navigator's raw details parameter before one decoding pass", () => {
  assert.equal(renderStudyOrb("%31").button("View study plan"), undefined);
  assert.ok(renderStudyOrb("%2531").button("View study plan"));
});

test("the launch lock spans the unfinished-attempt prompt and releases after cancel or a failed launch", async () => {
  const screen = renderStudyOrb(undefined, true);
  const start = screen.button("Start activity")?.props.onPress as () => void;
  const expand = screen.button("View study plan")?.props.onPress as () => void;
  start();
  await settle();
  expand();
  assert.equal(screen.replacements.length, 0);
  assert.equal(screen.requests.length, 0);
  screen.prompts[0].find((button) => button.text === "Cancel")?.onPress();
  await settle();
  assert.equal(screen.button("View study plan")?.props.disabled, false);

  start();
  await settle();
  screen.prompts[1].find((button) => button.text === "Discard attempt and continue")?.onPress();
  await settle();
  expand();
  assert.equal(screen.replacements.length, 0);
  assert.equal(screen.requests.length, 1);
  const error = new Error("Synthetic activity request failed after discard");
  screen.requests[0].reject(error);
  await settle();
  assert.equal(screen.failure()?.props.error, error);
  assert.equal(screen.button("View study plan")?.props.disabled, false);
});

test("an unfinished attempt on web releases the launch lock without waiting on a native prompt", async () => {
  const screen = renderStudyOrb(undefined, true, "web");
  (screen.button("Start activity")?.props.onPress as () => void)();
  await settle();
  assert.equal(screen.button("Start activity")?.props.disabled, false);
  assert.equal(screen.requests.length, 0);
  assert.equal(screen.prompts.length, 0);
});
