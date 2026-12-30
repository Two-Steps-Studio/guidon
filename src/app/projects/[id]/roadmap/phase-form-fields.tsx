import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { DatePicker, toDayValue } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { STATUS_CONFIG } from "./phase-status-config";
import type { PhaseStatus, RoadmapPhase } from "@/types/task";
import { Select } from "@/components/ui/select";
import type { PhaseFormState } from "./actions";

/** Shared fields for the create and edit phase dialogs, keyed by `idPrefix` so both can be on the page at once. */
export function PhaseFormFields({
  idPrefix,
  defaults,
  issue,
}: {
  idPrefix: string;
  issue?: PhaseFormState;
  defaults?: Pick<
    RoadmapPhase,
    "name" | "description" | "start_date" | "planned_end_date" | "status" | "completion_percentage"
  >;
}) {
  const t = useTranslations("roadmap");
  const errorId = `${idPrefix}-error`;
  const issueProps = (field: string) => issue?.field === field
    ? { "aria-invalid": true, "aria-describedby": errorId }
    : {};
  const message = (field: string) => issue?.field === field && issue.error
    ? <p id={errorId} role="alert" className="text-sm text-destructive">{issue.error}</p>
    : null;
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-name`}>{t("phaseNameLabel")}</Label>
        <Input id={`${idPrefix}-name`} name="name" defaultValue={defaults?.name} required {...issueProps("name")} />
        {message("name")}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-description`}>{t("descriptionLabel")}</Label>
        <Input id={`${idPrefix}-description`} name="description" defaultValue={defaults?.description ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-start`}>{t("startDateLabel")}</Label>
          <DatePicker id={`${idPrefix}-start`} name="start_date" defaultValue={toDayValue(defaults?.start_date)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-end`}>{t("endDateLabel")}</Label>
          <DatePicker id={`${idPrefix}-end`} name="planned_end_date" defaultValue={toDayValue(defaults?.planned_end_date)}
            invalid={issue?.field === "end"} aria-describedby={issue?.field === "end" ? errorId : undefined} />
          {message("end")}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-status`}>{t("statusLabel")}</Label>
          <Select
            id={`${idPrefix}-status`}
            name="status"
            {...issueProps("status")}
            defaultValue={defaults?.status ?? "planned"}
          >
            {(Object.keys(STATUS_CONFIG) as PhaseStatus[]).map((status) => (
              <option key={status} value={status}>
                {t("phaseStatus", { status })}
              </option>
            ))}
          </Select>
          {message("status")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-completion`}>{t("completionLabel")}</Label>
          <NumberInput
            id={`${idPrefix}-completion`}
            name="completion_percentage"
            min="0"
            max="100"
            defaultValue={defaults?.completion_percentage ?? 0}
          />
        </div>
      </div>
    </>
  );
}
