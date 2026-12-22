"use client";

import { useTranslations } from "next-intl";
import { Circle, ClipboardList, Heading1, LayoutDashboard, ListChecks, Plus, Sparkles, Square, SquareDashed, Trash2, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Node } from "reactflow";
import type { WhiteboardElementType } from "@/lib/data/whiteboard";
import { PEN_TYPES } from "./board-nodes";

/** Whiteboard-style elements, in toolbar order. */
const PEN_TOOLS = [
  { type: "heading", icon: Heading1, label: "addHeading" },
  { type: "text", icon: Type, label: "addText" },
  { type: "checklist", icon: ListChecks, label: "addChecklist" },
  { type: "section", icon: SquareDashed, label: "addSection" },
  { type: "summary", icon: LayoutDashboard, label: "addSummary" },
] as const;

interface WhiteboardToolbarProps {
  /** Viewers and testers only look at the board (RLS 107). */
  canEdit: boolean;
  /** AI on for the project and not hidden by the person. */
  ai: boolean;
  onAddSticky: () => void;
  onAddRectangle: () => void;
  onAddCircle: () => void;
  onAdd: (type: WhiteboardElementType) => void;
  tasksVisible: boolean;
  onToggleTasks: () => void;
  selectedNodes: Node[];
  onDeleteSelected: () => void;
  onColorChange: (color: string) => void;
  colors: string[];
  /** Marker colours for headings, text, lists and sections. */
  penColors: string[];
  onAIConvert: () => void;
}

/**
 * Pasek narzędzi tablicy - elementy tworzy kanwa na środku widoku (toolbar
 * tylko prosi), a podwójny klik na tle tworzy karteczkę pod kursorem,
 * także w trybie przewijania czy zaznaczania. Na telefonie same ikony
 * (podpisy dla czytników ekranu) z polami dotyku 44px, żeby pasek nie
 * zasłaniał płótna.
 */
export function WhiteboardToolbar({
  canEdit,
  ai,
  onAddSticky,
  onAddRectangle,
  onAddCircle,
  onAdd,
  tasksVisible,
  onToggleTasks,
  selectedNodes,
  onDeleteSelected,
  onColorChange,
  colors,
  penColors,
  onAIConvert,
}: WhiteboardToolbarProps) {
  const t = useTranslations("whiteboard");

  const singleSticky = selectedNodes.length === 1 && selectedNodes[0].type === "sticky";
  const selectedColors = selectedNodes.filter((node) => node.type === "sticky").length;
  const singlePen = selectedNodes.length === 1 && PEN_TYPES.has(selectedNodes[0].type ?? "");
  const palette = singleSticky ? colors : singlePen ? penColors : null;

  return (
    <div
      data-tour-toolbar
      className="absolute inset-x-0 bottom-6 z-50 mx-auto max-sm:bottom-24 flex w-fit max-w-[95%] flex-wrap items-center justify-center gap-2 rounded-full border border-border bg-background/80 p-2 shadow-lg backdrop-blur-md"
    >
      {canEdit && (
        <>
          <Button variant="ghost" size="sm" onClick={onAddSticky} className="gap-2 max-sm:size-11 max-sm:px-0">
            <Plus size={16} />
            <span className="max-sm:sr-only">{t("addSticky")}</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={onAddRectangle} className="gap-2 max-sm:size-11 max-sm:px-0" title={t("addRectangle")}>
            <Square size={14} />
            <span className="max-sm:sr-only">{t("addRectangle")}</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={onAddCircle} className="gap-2 max-sm:size-11 max-sm:px-0" title={t("addCircle")}>
            <Circle />
            <span className="max-sm:sr-only">{t("addCircle")}</span>
          </Button>

          <div className="mx-1 h-4 w-px bg-border" />
          {/* Icons only: the row would otherwise not fit; the name is the tooltip and the accessible label. */}
          {PEN_TOOLS.map((tool) => (
            <Button
              key={tool.type}
              variant="ghost"
              size="sm"
              onClick={() => onAdd(tool.type)}
              className="max-sm:size-11 max-sm:px-0"
              title={t(tool.label)}
              aria-label={t(tool.label)}
            >
              <tool.icon size={16} />
            </Button>
          ))}

          <div className="mx-1 h-4 w-px bg-border" />
        </>
      )}

      <Button
        variant={tasksVisible ? "secondary" : "ghost"}
        size="sm"
        onClick={onToggleTasks}
        className="gap-2 max-sm:size-11 max-sm:px-0"
      >
        <ClipboardList size={16} />
        <span className="max-sm:sr-only">{tasksVisible ? t("hideTasks") : t("showTasks")}</span>
      </Button>

      {ai && (
        <>
          <div className="mx-1 h-4 w-px bg-border" />
          <Button
            variant="ghost"
            size="sm"
            onClick={onAIConvert}
            disabled={selectedColors === 0}
            className="gap-2 max-sm:size-11 max-sm:px-0 text-primary disabled:opacity-50"
          >
            <Sparkles size={16} />
            <span className="max-sm:sr-only">{t("convertToTasks")}</span>
          </Button>
        </>
      )}

      {canEdit && palette && (
        <>
          <div className="mx-1 h-4 w-px bg-border" />
          <div className="flex items-center gap-1" role="group" aria-label={t("colorLabel")}>
            {palette.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => onColorChange(color)}
                aria-label={`${t("colorLabel")}: ${color}`}
                className="size-5 rounded-full border border-border transition-transform hover:scale-110"
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </>
      )}

      {canEdit && selectedNodes.length > 0 && (
        <>
          <div className="mx-1 h-4 w-px bg-border" />
          <Button variant="ghost" size="sm" onClick={onDeleteSelected} className="gap-2 max-sm:size-11 max-sm:px-0 text-destructive">
            <Trash2 size={16} />
            <span className="max-sm:sr-only">{t("deleteSelected")}</span>
          </Button>
        </>
      )}
    </div>
  );
}
