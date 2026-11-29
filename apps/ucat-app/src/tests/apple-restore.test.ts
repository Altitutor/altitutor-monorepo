import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { Script } from "node:vm";
import { transpileModule, ModuleKind, JsxEmit } from "typescript";

type Element = { type: unknown; props: Record<string, unknown> };
const cancelled =
  new Error(`FunctionCallException: Calling the 'restorePurchases' function has failed (at ExpoModulesCore/ConcurrentFunctionDefinition.swift:88)
→ Caused by: IapException: OPENIAP_ERROR_JSON: {"platform":"ios","code":"user-cancelled","__typename":"PurchaseError","message":"Request Canceled","debugMessage":"Request Canceled"} (at ExpoIap/ExpoIapHelper.swift:21)`);

// Render the real provider. Only native StoreKit, hooks and the network boundary
// are substituted; error mapping and the application workflow are real modules.
function renderPurchases(failure: unknown) {
  const queries = new QueryClient();
  const errors: unknown[] = [];
  const busy: unknown[] = [];
  let reconciled = false;
  let stateIndex = 0;
  const jsx = (type: unknown, props: Element["props"]): Element => ({
    type,
    props,
  });
  const mocks: Record<string, unknown> = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useCallback: (fn: unknown) => fn,
      useLayoutEffect: () => {},
      useEffect: () => {},
      useRef: (current: unknown) => ({ current }),
      useState: (value: unknown) => {
        const index = stateIndex++;
        return [
          value,
          (next: unknown) => {
            if (index === 0) busy.push(next);
            if (index === 2) errors.push(next);
          },
        ];
      },
    },
    "expo-constants": { default: { appOwnership: "standalone" } },
    "react-native": { AppState: {}, Linking: {} },
    "@tanstack/react-query": {
      useQueryClient: () => queries,
      useQuery: () => ({ data: { configured: true }, refetch: async () => {} }),
    },
    "@altitutor/shared": { UCAT_APPLE_PRODUCTS: [] },
    "@/features/auth/auth-provider": {
      useAuth: () => ({ session: { user: { id: "owner" } } }),
    },
    "@/lib/api": { api: async () => ({}) },
    "./purchase-context": { ApplePurchaseContext: "ApplePurchaseContext" },
  };
  const load = (path: string): Record<string, unknown> => {
    const module = { exports: {} as Record<string, unknown> };
    const code = transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: {
        module: ModuleKind.CommonJS,
        jsx: JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    new Script(`(function(require,module,exports){${code}\n})`, {
      filename: path,
    }).runInThisContext()(
      (name: string) => {
        if (name in mocks) return mocks[name];
        if (name.startsWith(".")) {
          const base = resolve(dirname(path), name);
          return load([`${base}.ts`, `${base}.tsx`].find(existsSync)!);
        }
        throw new Error(`Unexpected import: ${name}`);
      },
      module,
      module.exports,
    );
    return module.exports;
  };
  const mapping = load(
    resolve("../../node_modules/expo-iap/src/utils/errorMapping.ts"),
  );
  mocks["expo-iap"] = {
    ...mapping,
    useIAP: () => ({ connected: true, subscriptions: [] }),
    restorePurchases: async () => {
      if (failure !== undefined) throw failure;
    },
    getAvailablePurchases: async () => {
      reconciled = true;
      return [];
    },
  };
  const provider = load(
    resolve("src/features/apple-subscription/purchases.ios.tsx"),
  ).ApplePurchasesProvider as (props: Record<string, unknown>) => Element;
  const outer = provider({ ready: true });
  const rendered = (outer.type as (props: Element["props"]) => Element)(
    outer.props,
  );
  return {
    purchases: rendered.props.value as { restore: () => Promise<void> },
    errors,
    busy,
    queries,
    reconciled: () => reconciled,
  };
}

test("cancelling the Apple restore password prompt returns quietly without showing a native error", async () => {
  const screen = renderPurchases(cancelled);
  await assert.doesNotReject(screen.purchases.restore());
  assert.deepEqual(screen.errors.filter(Boolean), []);
  assert.equal(screen.busy.at(-1), false);
  assert.equal(screen.reconciled(), false);
});

test("a successful restore still reconciles purchases", async () => {
  const screen = renderPurchases(undefined);
  await screen.purchases.restore();
  assert.equal(screen.reconciled(), true);
  assert.equal(screen.busy.at(-1), false);
  assert.deepEqual(screen.errors.filter(Boolean), []);
});

test("a genuine native restore failure remains visible with friendly copy", async () => {
  const screen = renderPurchases(
    new Error(
      'OPENIAP_ERROR_JSON: {"platform":"ios","code":"network-error","message":"native diagnostic"} (at ExpoIapHelper.swift:21)',
    ),
  );
  await assert.rejects(screen.purchases.restore(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(error.message, /OPENIAP|swift|native diagnostic/);
    assert.match(error.message, /network|connection|internet/i);
    return true;
  });
  assert.equal(screen.errors.filter(Boolean).length, 1);
  assert.equal(screen.busy.at(-1), false);
});

test("a malformed native restore error is not mistaken for a cancellation", async () => {
  const screen = renderPurchases(
    new Error("OPENIAP_ERROR_JSON: {broken user-cancelled"),
  );
  await assert.rejects(screen.purchases.restore(), /Apple could not complete/);
  assert.equal(screen.errors.filter(Boolean).length, 1);
});

test("restore refreshes a mounted Free allowance after Apple finds no active purchases", async () => {
  const screen = renderPurchases(undefined);
  screen.queries.setQueryData(["quota"], { onlineTier: "unlimited" });
  const observer = new QueryObserver(screen.queries, {
    queryKey: ["quota"],
    queryFn: async () => ({ onlineTier: "free" }),
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(observer.getCurrentResult().data?.onlineTier, "unlimited");
    await screen.purchases.restore();
    assert.equal(observer.getCurrentResult().data?.onlineTier, "free");
  } finally {
    unsubscribe();
    screen.queries.clear();
  }
});
