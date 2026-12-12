"use client";

import { Download, ListTodo, Monitor, RefreshCw, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// What used to be Guidon Desktop's native menu bar. Shown only inside the
// app (its init script sets html[data-desktop]); each link is a real
// navigation to /_desktop/<action>, which the app catches and cancels
// (desktop/src-tauri/src/windows.rs) - so these are plain <a>, not <Link>.
const ACTIONS = [
  { action: "tasks", labelKey: "desktopTasks", icon: ListTodo },
  { action: "plugins", labelKey: "desktopPlugins", icon: Download },
  { action: "settings", labelKey: "desktopSettings", icon: Settings },
  { action: "updates", labelKey: "desktopUpdates", icon: RefreshCw },
] as const;

export function DesktopMenuItem() {
  const t = useTranslations("nav");
  return (
    <SidebarMenuItem className="hidden [html[data-desktop]_&]:block">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton type="button" tooltip={t("desktopApp")}>
            <Monitor />
            <span>{t("desktopApp")}</span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="end" className="min-w-52">
          {ACTIONS.map(({ action, labelKey, icon: Icon }) => (
            <DropdownMenuItem key={action} asChild>
              <a href={`/_desktop/${action}`}>
                <Icon />
                {t(labelKey)}
              </a>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

