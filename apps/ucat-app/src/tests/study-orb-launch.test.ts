import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { Script } from "node:vm";
import { JsxEmit, ModuleKind, transpileModule } from "typescript";

type Element = { type: unknown; props: Record<string, unknown> };
const requireFromApp = createRequire(import.meta.url);
const expoRouterDirectory = dirname(requireFromApp.resolve("expo-router/react-navigation"));
// Use Expo Router's actual stack reducer without loading the native bridge.
const { StackActions, StackRouter } = requireFromApp(
  join(expoRouterDirectory, "build/react-navigation/routers/StackRouter.js"),
) as Pick<typeof import("expo-router/react-navigation"), "StackActions" | "StackRouter">;
type Replacement = ReturnType<typeof StackActions.replace> & { source?: string; target?: string };

function renderStudyOrb(
  initialDetails?: string,
  unfinishedAttempt = false,
  platform = "android",
  sheet: "study-orb" | "trainer-start" = "study-orb",
) {
  const slots: { current: unknown }[] = [];
  let hookIndex = 0;
  const stack = StackRouter({ initialRouteName: "origin" });
  const config = {
    routeNames: ["origin", "study-orb", "trainer-start"],
    routeParamList: {},
    routeGetIdList: {},
  };
  const params = sheet === "study-orb"
    ? { details: initialDetails }
    : { trainerKey: "find_word", taskId: "synthetic-task", blockId: "synthetic-block" };
  let state = stack.getInitialState(config);
  const activeRoute = () => state.routes[state.index];
  const requests: ReturnType<typeof Promise.withResolvers<{ id: string }>>[] = [];
  const replacements: Replacement[] = [];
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
  const applyToStack = (action: Replacement | ReturnType<typeof StackActions.push | typeof StackActions.pop>) => {
    const next = stack.getStateForAction(state, action, config);
    // A targeted, unhandled action is consumed with unchanged state by useOnAction.
    if (!next || next === state) return;
    assert.equal(next.stale, false);
    const outgoingKey = activeRoute().key;
    state = next;
    if (activeRoute().key !== outgoingKey) slots.length = 0;
  };
  applyToStack(StackActions.push(sheet, params));
  const dismissSource = () => applyToStack(StackActions.pop());
  const enqueue = (action: Replacement) => {
    if (replacementFailure) {
      const error = replacementFailure;
      replacementFailure = undefined;
      throw error;
    }
    replacements.push(action);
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
      useQuery: () => ({ isPending: false }),
      useQueryClient: () => ({ invalidateQueries: async () => undefined, setQueryData: () => undefined }),
    },
    "expo-router": {
      useFocusEffect: () => undefined,
      useRoute: activeRoute,
      useNavigation: () => ({ getState: () => state, dispatch: enqueue }),
      useLocalSearchParams: () => Object.fromEntries(
        Object.entries(activeRoute().params ?? {}).map(([key, value]) => [
          key,
          typeof value === "string" ? decodeURIComponent(value) : value,
        ]),
      ),
      useRouter: () => ({
        replace: (href: { pathname: string; params: object }) =>
          enqueue(StackActions.replace(href.pathname.slice(1), href.params)),
      }),
    },
    "expo-router/react-navigation": { StackActions },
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
    "@/features/skill-trainer/catalogue": {
      useTrainers: () => ({ data: { trainers: [{ key: "find_word", name: "Find the word" }] } }),
    },
    "@/features/skill-trainer/components/trainer-demo": { TrainerDemo: "TrainerDemo" },
    "@altitutor/shared": { isUcatSkillTrainerKey: (key: string) => key === "find_word" },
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
      useOpenScreen: () => (href: unknown) => {
        destinations.push(href);
        if (sheet === "trainer-start") dismissSource();
      },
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
  const screen = load(`src/app/${sheet}.tsx`).default as () => Element;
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
    applyToStack(replacement);
  };
  return {
    button, failure, requests, replacements, destinations, prompts, expansionRequests,
    applyReplacement, dismissSource, activeRoute, stackKey: state.key,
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

test("Study Back or drag dismissal leaves the underlying route when replacement arrives later", () => {
  const screen = renderStudyOrb();
  (screen.button("View study plan")?.props.onPress as () => void)();
  screen.dismissSource();
  const origin = screen.activeRoute();
  assert.equal(origin.name, "origin");
  screen.applyReplacement();
  assert.equal(screen.activeRoute(), origin);
});

test("Trainer Start can dismiss its source before How to play replacement reaches the stack", () => {
  const screen = renderStudyOrb(undefined, false, "android", "trainer-start");
  const start = screen.button("Start trainer")?.props.onPress as () => void;
  (screen.button("How to play")?.props.onPress as () => void)();
  start();
  const origin = screen.activeRoute();
  assert.equal(origin.name, "origin");
  screen.applyReplacement();
  assert.equal(screen.activeRoute(), origin);
  assert.deepEqual(screen.destinations, [{
    pathname: "/trainer-play",
    params: { trainerKey: "find_word", taskId: "synthetic-task", blockId: "synthetic-block" },
  }]);
});

test("both mounted sheets replace their own route and keep the underlying route and trainer params", () => {
  for (const [sheet, button] of [["study-orb", "View study plan"], ["trainer-start", "How to play"]] as const) {
    const screen = renderStudyOrb(undefined, false, "android", sheet);
    const original = screen.activeRoute();
    (screen.button(button)?.props.onPress as () => void)();
    assert.equal(screen.replacements[0].target, screen.stackKey);
    assert.equal(screen.replacements[0].source, original.key);
    screen.applyReplacement();
    assert.equal(screen.activeRoute().name, sheet);
    assert.notEqual(screen.activeRoute().key, original.key);
    assert.deepEqual(screen.activeRoute().params, { ...original.params, details: "1" });
    assert.equal(screen.button(button), undefined);
    screen.dismissSource();
    assert.equal(screen.activeRoute().name, "origin");
  }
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
