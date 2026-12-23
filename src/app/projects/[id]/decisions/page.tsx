import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { CheckCircle2, Plus } from "lucide-react";
import { canManageProject, canWriteProject, requireProjectAccess } from "@/lib/data/project-access";
import { createClient } from "@/lib/supabase-server";
import { hasDirectDatabase } from "@/lib/db/pool";
import { withUser } from "@/lib/db/session";
import { CreateDecisionDialog } from "./create-decision-dialog";
import { DecisionCardMenu } from "./decision-card-menu";
import { STATUS_CONFIG, TYPE_COLORS } from "./decision-config";
import type { Decision } from "@/types/context";

export default async function ProjectDecisionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: projectId } = await params;
  const t = await getTranslations("decisions");
  const tCommon = await getTranslations("common");
  const access = await requireProjectAccess(projectId);
  const canWrite = canWriteProject(access.role);
  const canDelete = canManageProject(access.role);

  let decisions: Decision[];

  // Safety cap, not pagination - see src/app/projects/[id]/work/page.tsx
  // for the same reasoning applied to tasks.
  const LIST_LIMIT = 500;

  if (hasDirectDatabase()) {
    const result = await withUser(access.userId, ({ query }) =>
      query(
        "SELECT * FROM context_decisions WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2",
        [projectId, LIST_LIMIT]
      )
    );
    decisions = result.rows;
  } else {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("context_decisions")
      .select("*")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(LIST_LIMIT);
    if (error) throw new Error(`Failed to load decisions: ${error.message}`);

    decisions = (data ?? []) as Decision[];
  }

  return (
    <div className="container mx-auto max-w-7xl px-6 py-8">
      <div className="flex items-center gap-4 mb-8">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        {canWrite && (
          <CreateDecisionDialog
            projectId={projectId}
            projectColor={access.project.color}
          />
        )}
      </div>

      {decisions.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={t("emptyTitle")}
          description={t(canWrite ? "emptyDescription" : "emptyDescriptionReadOnly")}
          action={
            canWrite ? (
              <CreateDecisionDialog
                projectId={projectId}
                trigger={
                  <Button>
                    <Plus className="h-4 w-4" />
                    {t("createDecision")}
                  </Button>
                }
              />
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {decisions.map((decision) => {
            const statusConfig = STATUS_CONFIG[decision.status];
            const StatusIcon = statusConfig.icon;

            return (
              <Card key={decision.id} id={`decision-${decision.id}`} className="scroll-mt-24 target:ring-2 target:ring-primary">
                <CardHeader>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <CardTitle className="text-xl">{decision.title}</CardTitle>
                        <Badge className={statusConfig.color}>
                          <StatusIcon className="h-3 w-3 mr-1" />
                          {tCommon("decisionStatus", { status: decision.status })}
                        </Badge>
                        <Badge className={TYPE_COLORS[decision.decision_type]}>
                          {tCommon("decisionType", { type: decision.decision_type })}
                        </Badge>
                      </div>
                      {decision.description && <CardDescription>{decision.description}</CardDescription>}
                    </div>
                    {canWrite && (
                      <DecisionCardMenu projectId={projectId} decision={decision} canDelete={canDelete} />
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-2">
                    {decision.impact && (
                      <div>
                        <h4 className="text-sm font-semibold mb-1">{t("impact")}</h4>
                        <p className="text-sm text-muted-foreground">{decision.impact}</p>
                      </div>
                    )}
                    {decision.alternatives && decision.alternatives.length > 0 && (
                      <div>
                        <h4 className="text-sm font-semibold mb-1">{t("alternativesConsidered")}</h4>
                        {/* .join(', ') - the array previously rendered as raw
                            React children with no separator between entries. */}
                        <p className="text-sm text-muted-foreground">
                          {decision.alternatives.join(", ")}
                        </p>
                      </div>
                    )}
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
