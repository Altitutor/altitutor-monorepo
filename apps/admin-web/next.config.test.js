/** @jest-environment node */

jest.mock("@sentry/nextjs/config", () => ({
  withSentryConfig: (config) => config,
}));

const originalEnv = process.env;

afterEach(() => {
  process.env = originalEnv;
});

it.each([
  ["local", undefined, undefined, undefined, "false"],
  ["production release", "production", "production", undefined, "true"],
  ["Vercel fallback", undefined, "production", undefined, "true"],
  ["preview", "preview", "preview", undefined, "false"],
  ["custom target", "staging", "production", undefined, "false"],
  ["explicit opt-out", "production", "production", "false", "false"],
])(
  "sets the Admin auth diagnostic build flag for %s",
  async (_, target, vercel, override, expected) => {
    const env = { ...originalEnv };
    delete env.VERCEL_TARGET_ENV;
    delete env.VERCEL_ENV;
    delete env.NEXT_PUBLIC_ADMIN_AUTH_DIAGNOSTICS;
    if (target !== undefined) env.VERCEL_TARGET_ENV = target;
    if (vercel !== undefined) env.VERCEL_ENV = vercel;
    if (override !== undefined)
      env.NEXT_PUBLIC_ADMIN_AUTH_DIAGNOSTICS = override;
    process.env = env;

    await jest.isolateModulesAsync(async () => {
      const { default: config } = await import("./next.config.js");
      expect(config.env.NEXT_PUBLIC_ADMIN_AUTH_DIAGNOSTICS).toBe(expected);
    });
  },
);

it.each([
  ["preview", undefined, true],
  ["production", undefined, true],
  ["production", "staging", false],
  [undefined, undefined, false],
])(
  "configures Webpack memory optimizations for Vercel environment %s and target %s",
  async (vercel, target, enabled) => {
    const env = { ...originalEnv };
    delete env.VERCEL_ENV;
    delete env.VERCEL_TARGET_ENV;
    if (vercel !== undefined) env.VERCEL_ENV = vercel;
    if (target !== undefined) env.VERCEL_TARGET_ENV = target;
    process.env = env;

    await jest.isolateModulesAsync(async () => {
      const { default: config } = await import("./next.config.js");
      expect(config.experimental.webpackBuildWorker).toBe(enabled ? true : undefined);
      expect(config.experimental.webpackMemoryOptimizations).toBe(enabled);
    });
  },
);

it.each([
  ["preview", false, false],
  ["production", false, false],
  ["production", true, "filesystem"],
  ["local", false, "filesystem"],
])("sets the Webpack cache for %s (dev=%s)", async (target, dev, expected) => {
  process.env = { ...originalEnv, VERCEL_TARGET_ENV: target };

  await jest.isolateModulesAsync(async () => {
    const { default: config } = await import("./next.config.js");
    const webpackConfig = { cache: "filesystem" };
    const configured = config.webpack?.(webpackConfig, { dev }) ?? webpackConfig;
    expect(configured.cache).toBe(expected);
  });
});
