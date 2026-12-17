import { sanitizeNotificationRealtimeEvent, sanitizeSubjectCoverEvent } from '@altitutor/shared';
import { sentryWebCompatibilityOptions } from "@altitutor/shared";
import { resolveSentryCollection } from "@altitutor/shared";
import * as Sentry from "@sentry/nextjs";
import { recordAdminAuthNavigation } from "@/lib/sentry/admin-auth-diagnostics";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const hostname = typeof window === "undefined" ? undefined : window.location.hostname;
const collection = resolveSentryCollection({
  dsn,
  hostname,
  productionHosts: ["admin.altitutor.com"],
  deploymentEnvironment: process.env.NEXT_PUBLIC_SENTRY_DEPLOYMENT_ENVIRONMENT,
  explicitEnvironment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
  nodeEnvironment: process.env.NODE_ENV,
  disabled: process.env.NEXT_PUBLIC_SENTRY_DISABLED,
  testOptIn: process.env.NEXT_PUBLIC_SENTRY_TEST_OPT_IN,
});

const replayEnabled = collection.errors;

Sentry.init({
  dsn,
  enabled: collection.feedback,
  environment: collection.environment,
  sendClientReports: collection.errors,
  ...sentryWebCompatibilityOptions(),
  beforeSend: (event) => {
    if (!collection.errors && event.type !== "feedback") return null;
    const safe = sanitizeSubjectCoverEvent(event);
    return safe ? sanitizeNotificationRealtimeEvent(safe) : null;
  },
  beforeSendTransaction: (event) => collection.errors ? event : null,
  tracesSampleRate: collection.errors ? 0.1 : 0,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: replayEnabled ? 0.1 : 0,
  integrations: (defaults) => [
    ...defaults.filter((integration) => collection.errors || integration.name !== "BrowserSession").map((integration) => integration.name === "BrowserSession" ? Sentry.browserSessionIntegration({ lifecycle: "route" }) : integration),
    ...(replayEnabled
      ? [
          Sentry.replayIntegration({
            maskAllText: true,
            maskAllInputs: true,
            blockAllMedia: true,
            block: ['.sentry-block', '[data-sentry-block]', 'a[href*="/b/m_"]'],
          }),
        ]
      : []),
    Sentry.feedbackIntegration({
      autoInject: false,
      showBranding: false,
      showName: false,
      showEmail: false,
      enableScreenshot: false,
      formTitle: "Report a bug",
      messageLabel: "What happened?",
      messagePlaceholder:
        "What were you trying to do, what happened, and what did you expect?",
      submitButtonLabel: "Send bug report",
      successMessageText: "Thank you. Your bug report has been sent.",
      tags: { app: "admin-web" },
    }),
  ],
});

export const onRouterTransitionStart: typeof Sentry.captureRouterTransitionStart = (...args) => {
  recordAdminAuthNavigation();
  Sentry.captureRouterTransitionStart(...args);
};
