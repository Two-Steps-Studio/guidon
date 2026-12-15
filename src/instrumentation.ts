import * as Sentry from "@sentry/nextjs";

/**
 * Optional production error tracking - same "unset env var = fully inert"
 * philosophy as AI_PROVIDER (src/lib/ai/provider.ts) and STORAGE_PROVIDER: a
 * self-hosted instance that never sets SENTRY_DSN sends nothing anywhere,
 * and Sentry.init() is never even called. See docs/configuration.md.
 */
export async function register(): Promise<void> {
  if (process.env.SENTRY_DSN && (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge")) {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      tracesSampleRate: 0.1,
    });
  }

  // Keep the OTLP provider separate from the application's existing loggers.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("@/lib/posthog-logs");
    // Guidon Desktop's local server keeps its copies of cloud projects fresh.
    if (process.env.GUIDON_DESKTOP_LOCAL === "1") (await import("@/lib/desktop-sync/desktop")).startDesktopSync();
  }
}

export const onRequestError = Sentry.captureRequestError;
