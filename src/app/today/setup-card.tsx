import { useTranslations } from "next-intl";
import { PROJECT_NAV } from "@/components/layout/app-sidebar";
import type { ProjectType } from "@/types/project";
import type { SetupRequest, SetupValues } from "@/lib/work/setup-requests-core";

const SECTIONS = PROJECT_NAV.flatMap((group) => [...group.items]);
const FIELDS = ["name", "description", "project_type", "hidden_sections"] as const;

/** Everything an agent's request would create or change, so approving never holds a surprise. */
export function SetupCardBody({ request, children }: { request: SetupRequest; children?: React.ReactNode }) {
  const t = useTranslations("today.setup");
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const tSettings = useTranslations("settings");
  const { action, payload } = request;
  const creates = action === "create_project" || action === "create_organization";

  const show = (field: keyof SetupValues, values: SetupValues) => {
    if (field === "hidden_sections") {
      const names = (values.hidden_sections ?? []).map((section) => {
        const item = SECTIONS.find((entry) => entry.href === section);
        return item ? tNav(item.labelKey) : section;
      });
      return names.join(", ") || t("none");
    }
    if (field === "project_type" && values.project_type) return tCommon("projectType", { type: values.project_type as ProjectType });
    return values[field] || t("none");
  };

  const rows = FIELDS.filter((field) => field in payload.values && !(creates && field === "name")).map((field) => ({
    label: t(field),
    before: payload.before && show(field, payload.before),
    value: show(field, payload.values),
  }));
  if (payload.template) rows.push({ label: t("template"), before: undefined, value: tSettings(`labelStarter.${payload.template}.title`) });
  if (action === "create_project") {
    rows.unshift({ label: t("organization"), before: undefined, value: payload.new_organization ? t("newOrganization", { name: payload.new_organization }) : payload.target ?? "" });
  }

  return (
    <>
      <p className="text-sm">{t(`ask.${action}`, { app: request.app_name ?? "AI" })}</p>
      <h2 className="mt-2 text-xl font-semibold break-words">{creates ? payload.values.name : payload.target}</h2>
      {rows.length > 0 && <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="max-h-40 min-w-0 overflow-y-auto break-words whitespace-pre-wrap">
              {row.before !== undefined && <><del className="text-muted-foreground">{row.before}</del>{" \u2192 "}</>}
              {row.value}
            </dd>
          </div>
        ))}
      </dl>}
      {request.reason && (
        <blockquote className="mt-3 max-h-40 overflow-y-auto border-l-2 border-border pl-3 text-sm break-words whitespace-pre-wrap text-muted-foreground">{request.reason}</blockquote>
      )}
      {children}
    </>
  );
}
