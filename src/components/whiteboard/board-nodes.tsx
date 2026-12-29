"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Caveat } from "next/font/google";
import { useLocale, useTranslations } from "next-intl";
import { Handle, NodeResizer, Position } from "reactflow";
import { Plus } from "lucide-react";
import type { ChecklistItem, ShapeKind } from "@/lib/data/whiteboard";
import { getBoardSummaryAction } from "@/app/projects/[id]/whiteboard/actions";

// Marker handwriting for the whiteboard-style elements (heading, text, lists).
export const hand = Caveat({ subsets: ["latin", "latin-ext"], weight: ["500", "700"], display: "swap" });

/** Marker colours for heading, text and lists - like the pens on a real whiteboard. */
export const PEN_COLORS = ["#1f2937", "#1d4ed8", "#15803d", "#b91c1c", "#7c3aed"];
/** Element types written in marker (pen colours), as opposed to sticky notes. */
export const PEN_TYPES = new Set(["heading", "text", "checklist", "section"]);

export interface NoteData {
  content?: string;
  color?: string;
  shape?: ShapeKind;
  items?: ChecklistItem[];
  projectId?: string;
  /** Set on the written heading of a task board column. */
  column?: string;
  editable: boolean;
  onChange: (id: string, text: string) => void;
  onItems?: (id: string, items: ChecklistItem[]) => void;
}

/** Ref for a node with buttons inside: React Flow gives focusable nodes role="button", which hides those from screen readers. */
export const asGroup = (el: HTMLDivElement | null) => el?.closest(".react-flow__node")?.setAttribute("role", "group");

/** A marker colour that stays readable on the dark board: mixed towards white in dark mode. */
export const penStyle = (color: string | undefined) => ({ "--pen": color ?? PEN_COLORS[0] }) as React.CSSProperties;
export const PEN_TEXT = "text-[var(--pen)] dark:text-[color-mix(in_oklab,var(--pen)_30%,white)]";

/**
 * Text edited in place. It is set here, not rendered as a React child:
 * typing replaces the browser's text nodes and React would then crash
 * removing one it no longer owns.
 */
function Editable({
  text,
  editable,
  className,
  onCommit,
  onKeyDown,
  inputRef,
  placeholder,
}: {
  text: string;
  editable: boolean;
  className: string;
  onCommit: (text: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  inputRef?: (el: HTMLDivElement | null) => void;
  placeholder?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.innerText !== text) el.innerText = text;
  }, [text]);
  return (
    // nodrag/nopan: React Flow otherwise takes the pointer for dragging and the text never gets focus.
    <div
      ref={(el) => {
        ref.current = el;
        inputRef?.(el);
      }}
      data-placeholder={placeholder}
      className={`${className} whitespace-pre-wrap outline-none empty:before:text-current empty:before:opacity-40 empty:before:content-[attr(data-placeholder)]${editable ? " nodrag nopan cursor-text" : ""}`}
      contentEditable={editable}
      suppressContentEditableWarning
      onBlur={(e) => onCommit(e.currentTarget.innerText)}
      onKeyDown={onKeyDown}
    />
  );
}

/** The dots arrows start and end at (any dot connects to any, ConnectionMode.Loose). */
export function Handles({ editable, quiet = false }: { editable: boolean; quiet?: boolean }) {
  // Quiet: on marker writing the dots show only on hover or selection, like a clean whiteboard.
  const className = quiet
    ? "!opacity-0 [.react-flow__node:hover_&]:!opacity-100 [.react-flow__node.selected_&]:!opacity-100"
    : undefined;
  return (
    <>
      <Handle type="source" position={Position.Left} id="left" isConnectable={editable} className={className} />
      <Handle type="source" position={Position.Right} id="right" isConnectable={editable} className={className} />
    </>
  );
}

/** The note's text plus its arrow dots - shared by sticky notes and shapes. */
export function EditableText({ id, data }: { id: string; data: NoteData }) {
  return (
    <>
      <Handles editable={data.editable} />
      <Editable
        text={data.content ?? ""}
        editable={data.editable}
        className="min-h-[4.5rem] w-full text-sm"
        onCommit={(text) => data.onChange(id, text)}
      />
    </>
  );
}

export const HeadingNode = ({ id, data }: { id: string; data: NoteData }) => {
  const t = useTranslations("whiteboard");
  return (
    <div className={`${hand.className} ${PEN_TEXT} min-w-[12rem] px-2`} style={penStyle(data.color)}>
      <Handles editable={data.editable} quiet />
      <Editable
        text={data.content ?? ""}
        editable={data.editable}
        placeholder={t("headingPlaceholder")}
        className="text-6xl font-bold leading-none tracking-wide"
        onCommit={(text) => data.onChange(id, text)}
      />
    </div>
  );
};

export const TextNode = ({ id, data }: { id: string; data: NoteData }) => {
  const t = useTranslations("whiteboard");
  return (
    <div className={`${hand.className} ${PEN_TEXT} min-w-[6rem] px-1`} style={penStyle(data.color)}>
      <Handles editable={data.editable} quiet />
      <Editable
        text={data.content ?? ""}
        editable={data.editable}
        placeholder={t("textPlaceholder")}
        className={data.column ? "w-fit border-b-[3px] border-current/60 text-4xl font-bold leading-tight" : "text-3xl font-medium leading-tight"}
        onCommit={(text) => data.onChange(id, text)}
      />
    </div>
  );
};

/** A hand-drawn-looking box: ticked when done. */
function Tick({ done, label, onToggle, editable }: { done: boolean; label: string; onToggle: () => void; editable: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={!editable}
      onClick={onToggle}
      className="nodrag mt-1.5 grid size-5 shrink-0 place-items-center rounded-[3px] border-2 border-current disabled:cursor-default"
    >
      {done && (
        <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
          <path d="M3 8.5l3 3 7-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

/** "Goals:" / "TODO:" - a title and lines to tick off. Enter adds a line, Backspace on an empty one removes it. */
export const ChecklistNode = ({ id, data }: { id: string; data: NoteData }) => {
  const t = useTranslations("whiteboard");
  const items = data.items?.length ? data.items : [{ text: "", done: false }];
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const focusRow = (index: number) => requestAnimationFrame(() => rows.current[index]?.focus());
  const save = (next: ChecklistItem[]) => data.onItems?.(id, next);
  const setItem = (index: number, item: Partial<ChecklistItem>) =>
    save(items.map((current, i) => (i === index ? { ...current, ...item } : current)));

  const onRowKey = (index: number) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    const text = event.currentTarget.innerText;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const next = items.map((item, i) => (i === index ? { ...item, text } : item));
      next.splice(index + 1, 0, { text: "", done: false });
      save(next);
      focusRow(index + 1);
    } else if (event.key === "Backspace" && text === "" && items.length > 1) {
      event.preventDefault();
      save(items.filter((_, i) => i !== index));
      focusRow(Math.max(0, index - 1));
    }
  };

  return (
    <div ref={asGroup} className={`${hand.className} ${PEN_TEXT} w-[22rem] px-2`} style={penStyle(data.color)}>
      <Handles editable={data.editable} quiet />
      <Editable
        text={data.content ?? ""}
        editable={data.editable}
        placeholder={t("checklistPlaceholder")}
        className="mb-1 text-4xl font-bold"
        onCommit={(text) => data.onChange(id, text)}
      />
      <ul className="space-y-1">
        {items.map((item, index) => (
          <li key={index} className="flex items-start gap-2">
            <Tick
              done={item.done}
              editable={data.editable}
              label={item.text || t("checklistItem")}
              onToggle={() => setItem(index, { done: !item.done })}
            />
            <Editable
              text={item.text}
              editable={data.editable}
              placeholder={t("checklistItem")}
              inputRef={(el) => {
                rows.current[index] = el;
              }}
              className={`min-w-0 flex-1 text-2xl leading-snug ${item.done ? "line-through opacity-60" : ""}`}
              onCommit={(text) => text !== item.text && setItem(index, { text })}
              onKeyDown={onRowKey(index)}
            />
          </li>
        ))}
      </ul>
      {data.editable && (
        <button
          type="button"
          onClick={() => {
            save([...items, { text: "", done: false }]);
            focusRow(items.length);
          }}
          className="nodrag mt-1 flex items-center gap-1 font-sans text-xs opacity-50 hover:opacity-100"
        >
          <Plus className="size-3" aria-hidden />
          {t("checklistAdd")}
        </button>
      )}
    </div>
  );
};

/** A named area that splits the board into parts; resized by its corners. Drawn behind everything else. */
export const SectionNode = ({ id, data, selected }: { id: string; data: NoteData; selected: boolean }) => {
  const t = useTranslations("whiteboard");
  return (
    <div
      className={`${hand.className} ${PEN_TEXT} h-full w-full rounded-2xl border-[3px] border-dashed border-current/40 p-3`}
      style={penStyle(data.color)}
    >
      <NodeResizer isVisible={data.editable && selected} minWidth={160} minHeight={120} lineClassName="!border-primary" />
      <Editable
        text={data.content ?? ""}
        editable={data.editable}
        placeholder={t("sectionPlaceholder")}
        className="w-fit text-3xl font-bold opacity-80"
        onCommit={(text) => data.onChange(id, text)}
      />
    </div>
  );
};

type Summary = Awaited<ReturnType<typeof getBoardSummaryAction>>;

const PHASE_MARK: Record<string, string> = { completed: "✓", in_progress: "→", blocked: "✕", planned: "○" };
const [, BLUE, GREEN, RED] = PEN_COLORS;

/** A section heading inside the summary, underlined like on a whiteboard. */
function SummaryHeading({ children, color }: { children: React.ReactNode; color?: string }) {
  return (
    <h3 className={`mb-1 w-fit border-b-2 border-current/50 text-[1.7rem] font-bold leading-tight ${PEN_TEXT}`} style={penStyle(color)}>
      {children}
    </h3>
  );
}

/**
 * The project at a glance, written on the board: progress, tasks by
 * status, what is in progress, the next deadlines and the roadmap -
 * counted live from the project, so one screenshot of the board is a
 * full summary. Only its place on the board is saved.
 */
export const SummaryNode = ({ data }: { data: NoteData }) => {
  const t = useTranslations("whiteboard");
  const locale = useLocale();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!data.projectId) return;
    getBoardSummaryAction(data.projectId).then(setSummary, () => setFailed(true));
  }, [data.projectId]);
  const percent = summary && summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0;
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" });

  return (
    <div className={`${hand.className} ${PEN_TEXT} w-[44rem] px-2 text-2xl leading-snug`} style={penStyle(PEN_COLORS[0])}>
      <Handles editable={data.editable} quiet />
      <h2 className="mb-3 border-b-[3px] border-current/60 pb-1 text-5xl font-bold">
        {t("summaryTitle")}
      </h2>
      {failed ? (
        <p>{t("loadError")}</p>
      ) : !summary ? (
        <p className="opacity-60">…</p>
      ) : (
        <div className="grid grid-cols-2 gap-x-10 gap-y-4">
          <section>
            <SummaryHeading color={GREEN}>{t("summaryProgressTitle")}</SummaryHeading>
            <p>
              {t("summaryProgress", { done: summary.done, total: summary.total })} ({percent}%)
            </p>
            {/* Hand-drawn progress bar: an outline filled with diagonal strokes. */}
            <div
              className="mt-1 h-5 w-full -rotate-[0.6deg] rounded-md border-2 border-current"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={t("summaryProgress", { done: summary.done, total: summary.total })}
            >
              <div
                className="h-full rounded-sm"
                style={{
                  width: `${percent}%`,
                  backgroundImage: `repeating-linear-gradient(135deg, ${GREEN} 0 3px, transparent 3px 7px)`,
                }}
              />
            </div>
            {summary.overdue > 0 && (
              <p className={`mt-1 font-bold ${PEN_TEXT}`} style={penStyle(RED)}>
                {t("summaryOverdue", { count: summary.overdue })}
              </p>
            )}
          </section>

          <section>
            <SummaryHeading color={BLUE}>{t("summaryStatuses")}</SummaryHeading>
            <ul className="grid grid-cols-2 gap-x-4">
              {summary.statuses.map(({ label, count }) => (
                <li key={label} className="flex justify-between gap-2">
                  <span className="truncate pr-1">{label}</span>
                  <span className="font-bold tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <SummaryHeading color={BLUE}>{t("summaryInProgress")}</SummaryHeading>
            {summary.inProgress.length === 0 ? (
              <p className="opacity-60">{t("summaryNone")}</p>
            ) : (
              <ul>
                {summary.inProgress.map((title, i) => (
                  <li key={i} className="truncate pr-1">
                    – {title}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <SummaryHeading color={RED}>{t("summaryDeadlines")}</SummaryHeading>
            {summary.deadlines.length === 0 ? (
              <p className="opacity-60">{t("summaryNone")}</p>
            ) : (
              <ul>
                {summary.deadlines.map((deadline, i) => {
                  const late = deadline.late;
                  return (
                    <li key={i} className="flex justify-between gap-3">
                      <span className="truncate pr-1">– {deadline.title}</span>
                      <span className={`shrink-0 ${late ? `font-bold ${PEN_TEXT}` : ""}`} style={late ? penStyle(RED) : undefined}>
                        {day(deadline.due)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="col-span-2">
            <SummaryHeading color={GREEN}>{t("summaryRoadmap")}</SummaryHeading>
            {summary.phases.length === 0 ? (
              <p className="opacity-60">{t("summaryNone")}</p>
            ) : (
              <ol>
                {summary.phases.map((phase, i) => (
                  <li key={i} className={`flex max-w-[30rem] justify-between gap-3 ${phase.status === "in_progress" ? "font-bold" : ""}`}>
                    <span className="truncate pr-1">
                      <span aria-hidden className="mr-1 inline-block w-5">
                        {PHASE_MARK[phase.status] ?? "○"}
                      </span>
                      {phase.name}
                    </span>
                    <span className="shrink-0 tabular-nums opacity-80">
                      {phase.status === "completed" ? "100%" : `${phase.percent}%`}
                      {phase.end && phase.status !== "completed" ? ` · ${day(phase.end)}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
