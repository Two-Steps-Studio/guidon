"use client";

import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** What stands in for a file, its preview or the editor while it loads. */
export function FileLoading({ className }: { className?: string }) {
  const t = useTranslations("files");
  return (
    <p className={cn("flex items-center justify-center gap-2 text-sm text-muted-foreground", className)}>
      <Loader2 className="h-4 w-4 animate-spin" />
      {t("loading")}
    </p>
  );
}
