import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { PUBLIC_CLIENT_NAMESPACES, pickMessages } from "@/i18n/client-messages";
import { Toaster } from "sonner";
import { GlobalWebMcpTools } from "@/components/agent/web-mcp";
import { DitherBackground } from "@/components/layout/dither-background";
import { ConfirmActionHost } from "@/components/ui/confirm-action";
import { HintHost } from "@/components/ui/hints";
import { AnalyticsConsent } from "@/components/layout/analytics-consent";
import { SITE_URL } from "@/lib/site-url";
import { BRAND_COLORS } from "@/lib/brand-colors";
import { DEFAULT_THEME, THEME_COOKIE, isSupportedTheme } from "@/lib/theme";
import { getOptionalCurrentUser } from "@/lib/data/current-user";
import "./globals.css";


const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const SITE_NAME = "Guidon";
const SITE_TITLE = "Guidon | Project management for small teams and game studios";
const SITE_DESCRIPTION =
  "Task board, roadmap and decision log for small teams and game studios, with the why behind every task. Engine plugins for game devs, optional AI. Free to start.";

// Next ignores `viewport`/`themeColor` inside `metadata` - they must be a
// separate export, or the viewport-fit/interactive-widget settings never
// reach the page.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: BRAND_COLORS.blue },
    { media: "(prefers-color-scheme: dark)", color: BRAND_COLORS.midnightNavy },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  // iOS turns digit runs (counts, ids, dates) into tel: links before React
  // hydrates, so the server HTML stops matching - React error #418 on /admin.
  formatDetection: { telephone: false, email: false, address: false },
  keywords: [
    "project management for small teams",
    "task board",
    "decision log",
    "roadmap planning",
    "game dev project management",
    "indie game development",
    "Godot Unity Unreal plugins",
    "AI task management",
  ],
  // No site-wide canonical: inherited by every page that doesn't set its
  // own, it told search engines each of them was a copy of the homepage.
  // Pages set theirs (page.tsx, legal/*, developers).
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: "default",
  },
  // No title/description/url here: Next fills og:/twitter: title and
  // description from each page's own metadata, so a shared /developers link
  // shows that page instead of the homepage. og:url is left out for the same
  // reason - a fixed "/" marked every page as a copy of the homepage.
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    // Image comes from src/app/opengraph-image.tsx (Next's file-convention
    // OG image, generated at request time) - a properly sized 1200x630
    // branded card instead of the raw wordmark logo asset previously listed
    // here, which most link-preview surfaces rendered as a mostly-empty
    // card (wrong aspect ratio, transparent background).
  },
  twitter: {
    card: "summary_large_image",
    site: "@useGuidon",
  },
  other: { google: "notranslate" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const currentUser = await getOptionalCurrentUser();

  // "system" (the default) sets no data-theme attribute at all, so
  // globals.css's `@media (prefers-color-scheme: dark)` block picks
  // light/dark exactly as it always has. An explicit light/dark choice
  // (the account menu, account-menu.tsx) sets data-theme, which globals.css's
  // `:root[data-theme="dark"]`/`:root:not([data-theme="light"])` rules
  // already know how to override - reading the cookie here and setting the
  // attribute server-side (rather than a client-side effect) means the
  // correct theme paints on the very first frame, no flash of the other
  // theme while JS hydrates.
  const themeCookie = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = themeCookie && isSupportedTheme(themeCookie) ? themeCookie : DEFAULT_THEME;

  return (
    // Browser page translation (Chrome/Google Translate) rewrites text nodes React
    // still owns, and the next update crashes with "removeChild ... not a child".
    // The app is translated itself (language switcher), so opt out.
    <html
      translate="no"
      lang={locale}
      data-theme={theme === "system" ? undefined : theme}
      className={`${geistSans.variable} ${geistMono.variable} antialiased`}
    >
      <body className="relative isolate min-h-screen bg-background text-foreground">
        <DitherBackground />
        <NextIntlClientProvider locale={locale} messages={pickMessages(messages, PUBLIC_CLIENT_NAMESPACES)}>
          <div className="relative z-20">
            {/* No <main> here: each page shell supplies exactly one - the
                sidebar layout's SidebarInset for app pages, auth/layout.tsx,
                the landing and legal pages, /mini, error.tsx. Wrapping
                children here too nested two main landmarks on every page. */}
            {children}
            <ConfirmActionHost />
            <AnalyticsConsent />
            <GlobalWebMcpTools user={currentUser ? {
              id: currentUser.id,
              email: currentUser.email,
              fullName: currentUser.full_name,
            } : null} />
          </div>
          {/* Keep notifications outside the app stacking context so modal
              feedback stays visible. Explicit theme follows the saved choice. */}
          <HintHost />
          <Toaster theme={theme} richColors closeButton style={{ pointerEvents: "auto" }} toastOptions={{ style: { borderRadius: "var(--radius-lg)" } }} />
        </NextIntlClientProvider>
      </body>
      {/* Self-hosted installs have no relationship to the Guidon Cloud GA
          property - only load it when this is actually Guidon Cloud, same
          gating src/app/page.tsx already uses for cloud-only pricing. */}
    </html>
  );
}
