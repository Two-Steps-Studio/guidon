import { ModuleView } from "@/lib/work/module-view";
import { ModulePage } from "@/lib/work/module-page";
import type { ModuleManifest } from "@/lib/work/module-manifest";
import { modulePreviewRecords } from "@/lib/work/module-preview";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select } from "@/components/ui/select";

export function ModuleDraftPreview({ manifest, viewId, onView, labels }: {
  manifest: ModuleManifest; viewId: string; onView: (id: string) => void;
  labels: { view: string; empty: string; yes: string; no: string; ungrouped: string; unscheduled: string; edit: string; remove: string; actions: string; count: string };
}) {
  const view = manifest.views.find((candidate) => candidate.id === viewId) ?? manifest.views[0];
  const entity = view && view.type !== "page" && view.type !== "custom" ? manifest.entities.find((candidate) => candidate.id === view.entity) : undefined;
  return <div className="min-w-0 space-y-4">
    <label className="block space-y-1 text-sm">{labels.view}<Select aria-label={labels.view} value={view?.id ?? ""} onChange={(event) => onView(event.target.value)}>{manifest.views.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}</Select></label>
    <div className="overflow-x-auto">{view?.type === "form" ? <div className="space-y-3">{entity?.fields.filter(field => view.fields.includes(field.id) || field.required).map((field) => <label key={field.id} className="block space-y-1 text-sm"><span>{field.name}{field.required ? " *" : ""}</span>{field.type === "select" ? <Select disabled>{field.options.map((option) => <option key={option.value}>{option.label}</option>)}</Select> : field.type === "boolean" ? <input disabled type="checkbox" className="block" /> : field.type === "date" ? <DatePicker value="" disabled /> : field.type === "number" ? <NumberInput disabled /> : <Input disabled />}</label>)}</div> : view?.type === "page" ? <ModulePage view={view} records={modulePreviewRecords(manifest)} labels={{ empty: labels.empty, edit: labels.edit, remove: labels.remove }} /> : view && <ModuleView manifest={manifest} view={view} records={modulePreviewRecords(manifest)} labels={labels} />}</div>
  </div>;
}
