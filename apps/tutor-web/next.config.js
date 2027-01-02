const fs = require("fs");
const path = require("path");
const { withSentryConfig } = require("@sentry/nextjs/config");
const { getLocalDevOrigins } = require("../../scripts/next-dev-origins.cjs");

const deploymentEnvironment =
  process.env.VERCEL_TARGET_ENV || process.env.VERCEL_ENV || "local";

const isSentrySourceMapUploadConfigured = Boolean(
  process.env.SENTRY_AUTH_TOKEN &&
    process.env.SENTRY_ORG &&
    process.env.SENTRY_PROJECT,
);

/**
 * Next's webpack cannot load pdfjs-dist 5 ESM (`Object.defineProperty` on a
 * non-object). Serve the minified builds as static files and import them with
 * a native `import()` instead of bundling them.
 */
function copyPdfjsAssets() {
  const pkgDir = path.dirname(require.resolve("pdfjs-dist/package.json", { paths: [__dirname] }));
  const destDir = path.join(__dirname, "public", "pdfjs");
  fs.mkdirSync(destDir, { recursive: true });
  // Use the publisher's polyfilled bundle for Safari; API and worker must match.
  for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
    fs.copyFileSync(path.join(pkgDir, "legacy", "build", file), path.join(destDir, file));
  }
  for (const dir of ["wasm", "cmaps", "standard_fonts"]) {
    fs.cpSync(path.join(pkgDir, dir), path.join(destDir, dir), { recursive: true });
  }
}

copyPdfjsAssets();

const reactPdfDirectory = path.dirname(require.resolve("@react-pdf/renderer"));
const pdfkitDirectory = path.dirname(require.resolve("pdfkit", { paths: [reactPdfDirectory] }));

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: getLocalDevOrigins(),
  outputFileTracingIncludes: {
    // PDFKit 0.20.1 loads standard fonts with createRequire from its ESM build.
    // The trace picks up the ESM assets, so include the CommonJS files it loads.
    "/api/ucat/pdf-export": [
      path.relative(__dirname, path.join(pdfkitDirectory, "standard-fonts", "**", "*.cjs")),
    ],
  },
  env: {
    NEXT_PUBLIC_SENTRY_DEPLOYMENT_ENVIRONMENT: deploymentEnvironment,
  },
  typescript: {
    ignoreBuildErrors:
      process.env.ALTITUTOR_CI_BUILD === "true" ||
      process.env.ALTITUTOR_TYPECHECK_VERIFIED === "true",
  },
  experimental: {
    // Release each Webpack compiler's memory before starting the next one on Preview.
    webpackBuildWorker: deploymentEnvironment === "preview" ? true : undefined,
    webpackMemoryOptimizations: deploymentEnvironment === "preview",
  },
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@altitutor/email", "@altitutor/shared", "@altitutor/ui"],
  webpack: (config) => {
    config.resolve = config.resolve || {};
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      canvas: false,
    };
    return config;
  },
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
