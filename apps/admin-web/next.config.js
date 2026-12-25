const { withSentryConfig } = require("@sentry/nextjs/config");

const deploymentEnvironment =
  process.env.VERCEL_TARGET_ENV || process.env.VERCEL_ENV || "local";

const useWebpackMemoryOptimizations =
  deploymentEnvironment === "preview" || deploymentEnvironment === "production";

const isSentrySourceMapUploadConfigured = Boolean(
  process.env.SENTRY_AUTH_TOKEN &&
    process.env.SENTRY_ORG &&
    process.env.SENTRY_PROJECT,
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_SENTRY_DEPLOYMENT_ENVIRONMENT: deploymentEnvironment,
    // DEV-61: remove this production default once the capture distinguishes the auth transition.
    NEXT_PUBLIC_ADMIN_AUTH_DIAGNOSTICS:
      process.env.NEXT_PUBLIC_ADMIN_AUTH_DIAGNOSTICS ??
      (deploymentEnvironment === "production" ? "true" : "false"),
  },
  typescript: {
    ignoreBuildErrors:
      process.env.ALTITUTOR_CI_BUILD === "true" ||
      process.env.ALTITUTOR_TYPECHECK_VERIFIED === "true",
  },
  experimental: {
    // Reclaim each compiler's memory before starting the next hosted phase.
    webpackBuildWorker: useWebpackMemoryOptimizations ? true : undefined,
    webpackMemoryOptimizations: useWebpackMemoryOptimizations,
  },
  webpack: useWebpackMemoryOptimizations
    ? (config, { dev }) => {
        // Serializing the production module cache can exceed the build container's memory.
        if (!dev) config.cache = false;
        return config;
      }
    : undefined,
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@altitutor/email", "@altitutor/shared", "@altitutor/ui"],
};

module.exports = withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: {
    disable: !isSentrySourceMapUploadConfigured,
    deleteSourcemapsAfterUpload: true,
  },
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
