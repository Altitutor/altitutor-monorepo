import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { queryClient } from "@/lib/react-query/client";
import { useScoreProjection } from "../use-score-projection";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

it.each([
  {
    status: 401,
    message: "Unauthorized",
    retryAfter: null,
  },
  {
    status: 503,
    message: "Account service is temporarily unavailable",
    retryAfter: "5",
  },
])(
  "passes HTTP $status to the query and retains its configured retry",
  async ({ status, message, retryAfter }) => {
    const request = jest.fn().mockResolvedValue({
      ok: false,
      status,
      headers: new Headers(retryAfter ? { "Retry-After": retryAfter } : {}),
      json: async () => ({ error: message }),
    });
    globalThis.fetch = request;

    const defaults = queryClient.getDefaultOptions();
    const client = new QueryClient({
      defaultOptions: {
        ...defaults,
        // Keep the production retry count and remove its delay from the test.
        queries: { ...defaults.queries, retryDelay: 0, gcTime: 0 },
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useScoreProjection(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith("/api/ucat/score-projection");
    expect(result.current.error).toMatchObject({ status, message, retryAfter });
  },
);
