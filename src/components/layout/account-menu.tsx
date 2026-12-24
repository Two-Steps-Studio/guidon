"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  Bot,
  Cloud,
  ChevronsUpDown,
  Download,
  Languages,
  ListTodo,
  LogOut,
  MessageSquarePlus,
  Monitor,
  Moon,
  RefreshCw,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
} from "lucide-react";
import { initialsFor } from "@/lib/people";
import { SUPPORTED_THEMES, type Theme } from "@/lib/theme";
import { SUPPORTED_LOCALES } from "@/i18n/locales";
import { setTheme } from "@/app/actions/set-theme";
import { setLocale } from "@/app/actions/set-locale";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FeedbackDialog } from "@/components/layout/feedback-dialog";
import { LOCALE_LABELS } from "@/components/layout/language-switcher";
import { startWalkthrough } from "@/components/layout/walkthrough-tour";

const THEME_ICONS = { light: Sun, dark: Moon, system: Monitor };

// What used to be Guidon Desktop's native menu bar. Shown only inside the
// app (its init script sets html[data-desktop]); each link is a real
// navigation to /_desktop/<action>, which the app catches and cancels
// (desktop/src-tauri/src/windows.rs) - so these are plain <a>, not <Link>.
const DESKTOP_ACTIONS = [
  { action: "tasks", labelKey: "desktopTasks", icon: ListTodo },
  { action: "plugins", labelKey: "desktopPlugins", icon: Download },
  { action: "settings", labelKey: "desktopSettings", icon: Settings },
  { action: "updates", labelKey: "desktopUpdates", icon: RefreshCw },
] as const;

interface AccountMenuProps {
  user: { full_name?: string; email?: string; avatar_url?: string };
  /** Resolved server-side from the theme cookie - see layout.tsx. */
  currentTheme: Theme;
}

/**
 * The sidebar footer's one account row: profile, theme, language, Guidon
 * Desktop, the tour, feedback and log out live in its menu, so the footer
 * takes one row instead of eight and the modules above keep the space.
 */
export function AccountMenu({ user, currentTheme }: AccountMenuProps) {
  const t = useTranslations("nav");
  const tProfile = useTranslations("profile");
  const tTour = useTranslations("walkthrough");
  const tFeedback = useTranslations("feedback");
  const tLegal = useTranslations("landing.footer");
  const locale = useLocale();
  const { isMobile } = useSidebar();
  const [, startTransition] = useTransition();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const ThemeIcon = THEME_ICONS[currentTheme];

  return (
    <SidebarMenuItem>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton
            size="lg"
            tooltip={user.full_name || user.email}
            data-tour="walkthrough"
            // Collapsed, the same 32 px square as the icons around it, not a 48 px tall one;
            // my-2 keeps the row 48 px so it doesn't jump on collapse (e2e board-layout).
            className="group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:!h-8 group-data-[collapsible=icon]:my-2"
          >
            <Avatar className="size-6 shrink-0">
              <AvatarImage src={user.avatar_url || undefined} />
              <AvatarFallback className="text-[10px] font-medium">{initialsFor(user)}</AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col text-left group-data-[collapsible=icon]:hidden">
              <span className="truncate text-sm font-medium">{user.full_name || t("user")}</span>
              <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </div>
            <ChevronsUpDown className="ml-auto h-4 w-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="min-w-56">
          <DropdownMenuItem asChild>
            <Link href="/profile">
              <User />
              {tProfile("title")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ThemeIcon />
              {tProfile("themeLabel")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={currentTheme}
                onValueChange={(value) => startTransition(async () => { await setTheme(value); })}
              >
                {SUPPORTED_THEMES.map((theme) => (
                  <DropdownMenuRadioItem key={theme} value={theme}>
                    {tProfile(`theme_${theme}`)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Languages />
              {tProfile("languageLabel")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={locale}
                onValueChange={(value) => startTransition(async () => { await setLocale(value); })}
              >
                {SUPPORTED_LOCALES.map((l) => (
                  <DropdownMenuRadioItem key={l} value={l}>
                    {LOCALE_LABELS[l]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="hidden [html[data-desktop]_&]:flex">
              <Monitor />
              {t("desktopApp")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-52">
              {/* Only on Guidon Desktop's local server (html[data-desktop-local], windows.rs). */}
              <DropdownMenuItem asChild className="hidden [html[data-desktop-local]_&]:flex">
                <Link href="/desktop/cloud">
                  <Cloud />
                  {t("desktopCloud")}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild className="hidden [html[data-desktop-local]_&]:flex">
                <Link href="/desktop/ai">
                  <Bot />
                  {t("desktopAi")}
                </Link>
              </DropdownMenuItem>
              {DESKTOP_ACTIONS.map(({ action, labelKey, icon: Icon }) => (
                <DropdownMenuItem key={action} asChild>
                  <a href={`/_desktop/${action}`}>
                    <Icon />
                    {t(labelKey)}
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={startWalkthrough}>
            <Sparkles />
            {tTour("launcher")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setFeedbackOpen(true)}>
            <MessageSquarePlus />
            {tFeedback("sendFeedback")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/legal/terms">
              <Scale />
              {tLegal("terms")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/legal/privacy">
              <ShieldCheck />
              {tLegal("privacy")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* /auth/logout (auth/logout/logout-client.tsx) signs the user out on visit. */}
          <DropdownMenuItem asChild>
            <Link href="/auth/logout">
              <LogOut />
              {t("logOut")}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </SidebarMenuItem>
  );
}
