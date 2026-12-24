import { useLocale, useTranslations } from "next-intl";
import { formatDueDate } from "@/lib/work/task-board";
import type { PlannedChange } from "@/lib/work/organize-core";
import type { SetupRequest } from "@/lib/work/setup-requests-core";
import { cn } from "@/lib/utils";

/** Every change of an agent's plan for the whole project; unticked ones are left out. */
export function PlanList({ request, leftOut, onToggle }: { request: SetupRequest; leftOut: readonly string[]; onToggle: (ids: string[], include: boolean) => void }) {
  const t = useTranslations("today.plan");
  const changes = request.payload.changes ?? [];
  const groups = [...new Set(changes.map((change) => change.type))].map((type) => ({ type, items: changes.filter((change) => change.type === type) }));
  return (
    <div className="mt-3 max-h-[55vh] space-y-4 overflow-y-auto pr-1" tabIndex={0} role="group" aria-label={t("list")}>
      {groups.map(({ type, items }) => {
        const ids = items.map((change) => change.id);
        const all = ids.every((id) => !leftOut.includes(id));
        return (
          <section key={type}>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="size-4 accent-primary" checked={all} onChange={() => onToggle(ids, !all)} />
              {t(`type.${type}` as "type.task")} ({items.length})
            </label>
            <ul className="mt-1.5 space-y-1.5">
              {items.map((change) => (
                <li key={change.id}>
                  <label className={cn("flex cursor-pointer items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm", leftOut.includes(change.id) && "opacity-50")}>
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={!leftOut.includes(change.id)} onChange={() => onToggle([change.id], leftOut.includes(change.id))} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words">{change.title}</span>
                      <Difference change={change} labels={request.payload.labels ?? {}} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Difference({ change, labels }: { change: PlannedChange; labels: Record<string, string> }) {
  const t = useTranslations("today.plan");
  const locale = useLocale();
  if (change.op === "delete") return <span className="text-xs font-medium text-danger">{t("delete")}</span>;
  if (change.of) return <span className="text-xs break-words text-muted-foreground">{t("duplicate", { title: change.of.title })}</span>;
  const show = (field: string, value: unknown) => {
    if (value === null || value === undefined || (Array.isArray(value) && !value.length)) return t("empty");
    if (Array.isArray(value)) return value.join(", ");
    if (field.endsWith("_date")) return formatDueDate(String(value), locale);
    return change.type === "task" && (field === "status" || field === "priority") ? labels[String(value)] ?? String(value) : String(value);
  };
  return Object.keys(change.set ?? {}).map((field) => (
    <span key={field} className="block max-h-40 overflow-y-auto text-xs break-words whitespace-pre-wrap text-muted-foreground">
      {t(`field.${field}` as "field.title")}: <del>{show(field, change.before[field])}</del>{" \u2192 "}<span className="text-foreground">{show(field, change.set?.[field])}</span>
    </span>
  ));
}
