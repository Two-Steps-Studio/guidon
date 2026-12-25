import { cache } from "react";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AppSidebar, type AppSidebarProps } from "@/components/layout/app-sidebar";
import { KeyboardShortcuts } from "@/components/layout/keyboard-shortcuts";
import { CommandPalette } from "@/components/layout/command-palette";
import { NotificationsBell } from "@/components/layout/notifications-bell";
import { SIDEBAR_GROUPS_COOKIE, parseCollapsedGroups } from "@/lib/sidebar-groups";
import { DEFAULT_THEME, THEME_COOKIE, isSupportedTheme } from "@/lib/theme";
import { hasDirectDatabase } from "@/lib/db/pool";
import { isBillingConfigured } from "@/lib/billing/stripe";
import { getCurrentUser } from "@/lib/data/current-user";
import { getPinnedTasks, type PinnedTask } from "@/lib/data/pinned-tasks";
import { PinnedTasksProvider } from "@/components/work/pinned-tasks-context";
import { getPinnedProjects, type PinnedProject } from "@/lib/data/pinned-projects";
import { PinnedProjectsProvider } from "@/components/projects/pinned-projects-context";
import { AppMessages } from "@/components/layout/app-messages";
import { WalkthroughAutoOpen } from "@/components/layout/walkthrough-tour";
import { Companion } from "@/components/companion/companion";
import { BetaBadge } from "@/components/layout/beta-badge";
import { showCustomModuleNavigation } from "@/lib/data/custom-module-navigation";

type AppShellProps = AppSidebarProps & { children: React.ReactNode };

/** The sidebar's pins, once per request. Pages start it beside their own reads, so the shell doesn't wait for it after them. */
export const preloadPins = cache((userId: string): Promise<[PinnedTask[], PinnedProject[]]> =>
  Promise.all([getPinnedTasks(userId), getPinnedProjects(userId)]).catch(() => [[], []])
);

/**
 * Reads the sidebar's own persistence cookie server-side so the first paint
 * already matches the user's last collapsed/expanded choice - the shadcn
 * sidebar primitive writes this cookie client-side on every toggle
 * (src/components/ui/sidebar.tsx's SIDEBAR_COOKIE_NAME), this just reads it
 * back before rendering instead of always defaulting to expanded.
 */
export async function AppShell({ children, ...sidebarProps }: AppShellProps) {
  const showCustomModules = showCustomModuleNavigation();
  const cookieStore = await cookies();
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false";
  const themeCookie = cookieStore.get(THEME_COOKIE)?.value;
  const currentTheme = themeCookie && isSupportedTheme(themeCookie) ? themeCookie : DEFAULT_THEME;
  const tNav = await getTranslations("nav");
  // Pinned tasks (migration 074) in the sidebar on every page; a failure
  // here (no column yet, signed out) just means an empty list. The id is
  // kept separately to key the walkthrough's per-account "seen" flag.
  let pinnedTasks: PinnedTask[] = [];
  let pinnedProjects: PinnedProject[] = [];
  let userId: string | null = null;
  try {
    userId = (await getCurrentUser()).id;
    [pinnedTasks, pinnedProjects] = await preloadPins(userId);
  } catch {
    pinnedTasks = [];
    pinnedProjects = [];
  }

  return (
    <AppMessages admin={!!sidebarProps.adminPages?.length}>
    <PinnedProjectsProvider initial={pinnedProjects}>
    <PinnedTasksProvider initial={pinnedTasks}>
    <SidebarProvider defaultOpen={defaultOpen}>
      <AppSidebar
        {...sidebarProps}
        showCustomModules={showCustomModules}
        currentTheme={currentTheme}
        collapsedGroups={parseCollapsedGroups(cookieStore.get(SIDEBAR_GROUPS_COOKIE)?.value)}
        // Plans only exist on Guidon Cloud (self-hosted has no limits - see
        // the billing page), and upgrading needs Stripe.
        showUpgrade={!hasDirectDatabase() && isBillingConfigured()}
      />
      <SidebarInset>
        <header className="sticky top-0 z-30 bg-background flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarTrigger aria-label={tNav("toggleSidebar")} />
            </TooltipTrigger>
            <TooltipContent side="bottom">{tNav("toggleSidebar")}</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" className="h-4" />
          <BetaBadge />
          {/* The agents at work in the open project (components/work/agent-presence.tsx). */}
          <div id="header-agents" className="flex min-w-0 flex-1 justify-end" />
          <CommandPalette key={sidebarProps.projectId ?? "global"} currentProjectId={sidebarProps.projectId} disabledModules={sidebarProps.disabledModules} showCustomModules={showCustomModules}
            adminUserDirectory={sidebarProps.adminPages?.includes("/admin/users")} />
          <NotificationsBell />
        </header>
        {children}
        <KeyboardShortcuts />
        {/* Przewodnik po aplikacji: automatycznie raz na konto (nowa
            rejestracja też), z opcją „pomiń i nie pokazuj ponownie". */}
        <WalkthroughAutoOpen userId={userId} />
        {/* Gido, the companion: always in the corner, tips for the current page. */}
        <Companion />
      </SidebarInset>
    </SidebarProvider>
    </PinnedTasksProvider>
    </PinnedProjectsProvider>
    </AppMessages>
  );
}
