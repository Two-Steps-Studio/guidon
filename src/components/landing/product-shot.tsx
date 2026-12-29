import Image from "next/image";
import { cn } from "@/lib/utils";
import dashboardLight from "../../../public/landing/window-dashboard-light.webp";
import dashboardDark from "../../../public/landing/window-dashboard-dark.webp";
import gameReportsLight from "../../../public/landing/gameReports-light.webp";
import gameReportsDark from "../../../public/landing/gameReports-dark.webp";

const SHOTS = {
  dashboard: { light: dashboardLight, dark: dashboardDark },
  gameReports: { light: gameReportsLight, dark: gameReportsDark },
};

export type ProductShotProps = { name: keyof typeof SHOTS; alt: string };

/** One real product screenshot in the visitor's theme, for pages without the landing page's switcher. */
export function ProductShot({ name, alt, className }: ProductShotProps & { className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-border shadow-sm", className)}>
      {(["light", "dark"] as const).map((theme) => (
        <Image
          key={theme}
          src={SHOTS[name][theme]}
          alt={alt}
          placeholder="blur"
          sizes="(min-width: 1024px) 976px, 96vw"
          className={cn("h-auto w-full", theme === "light" ? "dark:hidden" : "hidden dark:block")}
        />
      ))}
    </div>
  );
}
