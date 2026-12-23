import { getLocale, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Calendar, Plus, TrendingUp } from "lucide-react";
import { canManageProject, requireProjectAccess } from "@/lib/data/project-access";
import { createClient } from "@/lib/supabase-server";
import { hasDirectDatabase } from "@/lib/db/pool";
import { withUser } from "@/lib/db/session";
import { formatCalendarDate } from "@/lib/date";
import { CreatePhaseDialog } from "./create-phase-dialog";
import { PhaseCardMenu } from "./phase-card-menu";
import { STATUS_CONFIG } from "./phase-status-config";
import type { RoadmapPhase } from "@/types/task";

export default async function ProjectRoadmapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: projectId } = await params;
  const t = await getTranslations("roadmap");
  const locale = await getLocale();
  const access = await requireProjectAccess(projectId);
  const canManage = canManageProject(access.role);

  // Safety cap, not pagination - same pattern as decisions/memory/knowledge/
  // context (LIST_LIMIT = 500). No plan-level cap bounds phase count.
  const LIST_LIMIT = 500;

  let phases: RoadmapPhase[];

  if (hasDirectDatabase()) {
    const result = await withUser(access.userId, ({ query }) =>
      query(
        "SELECT * FROM roadmap_phases WHERE project_id = $1 ORDER BY sort_order ASC NULLS LAST LIMIT $2",
        [projectId, LIST_LIMIT]
      )
    );
    phases = result.rows;
  } else {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("roadmap_phases")
      .select("*")
      .eq("project_id", projectId)
      .order("sort_order", { ascending: true, nullsFirst: false })
      .limit(LIST_LIMIT);
    if (error) throw new Error(`Failed to load roadmap phases: ${error.message}`);

    phases = (data ?? []) as RoadmapPhase[];
  }

  return (
    <div className="container mx-auto max-w-7xl px-6 py-8">
      <div className="flex items-center gap-4 mb-8">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        {canManage && (
          <CreatePhaseDialog
            projectId={projectId}
            projectColor={access.project.color}
          />
        )}
      </div>

      {phases.length === 0 ? (
        <EmptyState
          icon={TrendingUp}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={
            canManage ? (
              <CreatePhaseDialog
                projectId={projectId}
                trigger={
                  <Button>
                    <Plus className="h-4 w-4" />
                    {t("createPhase")}
                  </Button>
                }
              />
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {phases.map((phase) => {
            const config = STATUS_CONFIG[phase.status];
            const Icon = config.icon;
            const statusLabel = t("phaseStatus", { status: phase.status });
            // A finished phase is 100%, as on the whiteboard, whatever number was typed in before.
            const progress = phase.status === "completed" ? 100 : phase.completion_percentage;

            return (
              <Card key={phase.id} id={`phase-${phase.id}`} className="relative scroll-mt-24 target:ring-2 target:ring-primary">
                <div className="absolute left-6 top-0 bottom-0 w-0.5 bg-border" />
                <div 
                  className="absolute left-4 top-6 w-4 h-4 rounded-full bg-primary border-4 border-background z-10"
                  style={access.project.color ? { backgroundColor: access.project.color } : undefined}
                />

                <CardHeader className="pl-12">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <CardTitle className="text-xl">{phase.name}</CardTitle>
                        <Badge className={config.color}>
                          <Icon className="h-3 w-3 mr-1" />
                          {statusLabel}
                        </Badge>
                      </div>
                      {phase.description && <CardDescription>{phase.description}</CardDescription>}
                    </div>
                    {canManage && <PhaseCardMenu projectId={projectId} phase={phase} />}
                  </div>
                </CardHeader>
                <CardContent className="pl-12">
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="flex items-center gap-2 text-sm">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">{t("start")}</span>
                      <span>
                        {phase.start_date ? formatCalendarDate(phase.start_date, locale) : t("notSet")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">{t("end")}</span>
                      <span>
                        {phase.planned_end_date
                          ? formatCalendarDate(phase.planned_end_date, locale)
                          : t("notSet")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <TrendingUp className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">{t("progress")}</span>
                      <span>{progress}%</span>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="w-full bg-muted rounded-full h-2">
                      <div
                        className="bg-primary h-2 rounded-full"
                        style={{ 
                          width: `${progress}%`,
                          backgroundColor: access.project.color || undefined
                        }}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
