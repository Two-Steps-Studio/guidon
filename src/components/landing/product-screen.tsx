"use client";

import Image from "next/image";
import { useState } from "react";
import boardLight from "../../../public/landing/window-board-light.webp";
import boardDark from "../../../public/landing/window-board-dark.webp";
import whiteboardLight from "../../../public/landing/window-whiteboard-light.webp";
import whiteboardDark from "../../../public/landing/window-whiteboard-dark.webp";
import gameReportsLight from "../../../public/landing/window-gameReports-light.webp";
import gameReportsDark from "../../../public/landing/window-gameReports-dark.webp";
import dashboardLight from "../../../public/landing/window-dashboard-light.webp";
import dashboardDark from "../../../public/landing/window-dashboard-dark.webp";
import decisionsLight from "../../../public/landing/window-decisions-light.webp";
import decisionsDark from "../../../public/landing/window-decisions-dark.webp";
import roadmapLight from "../../../public/landing/window-roadmap-light.webp";
import roadmapDark from "../../../public/landing/window-roadmap-dark.webp";

const screenshots = {
  board: { light: boardLight, dark: boardDark },
  whiteboard: { light: whiteboardLight, dark: whiteboardDark },
  gameReports: { light: gameReportsLight, dark: gameReportsDark },
  dashboard: { light: dashboardLight, dark: dashboardDark },
  decisions: { light: decisionsLight, dark: decisionsDark },
  roadmap: { light: roadmapLight, dark: roadmapDark },
};

type ProductView = { key: keyof typeof screenshots; title: string; alt: string };

/** Real product views, selected by the visitor rather than an autoplay carousel. */
export function ProductScreen({ label, views }: { label: string; views: ProductView[] }) {
  const [selected, setSelected] = useState(0);
  const view = views[selected];
  return <div data-product-screen>
    <div role="group" aria-label={label} className="flex min-h-14 items-center justify-center-safe gap-1 overflow-x-auto border-b border-border bg-background px-2 py-1.5">
      {views.map((option, index) => <button key={option.key} type="button" aria-pressed={selected === index}
        onClick={() => setSelected(index)}
        className={`min-h-11 shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition-colors md:px-4 md:text-sm ${selected === index ? "bg-primary/10 text-primary" : "text-text-secondary hover:bg-muted"}`}>
        {option.title}
      </button>)}
    </div>
    <div className="relative aspect-[8/5] overflow-hidden bg-background">
      {(["light", "dark"] as const).map(theme => <Image key={`${view.key}-${theme}`}
        src={screenshots[view.key][theme]} alt={view.alt} placeholder="blur"
        sizes="(min-width: 1264px) 1200px, 96vw"
        className={`h-auto w-full ${theme === "light" ? "dark:hidden" : "hidden dark:block"}`} />)}
    </div>
  </div>;
}
