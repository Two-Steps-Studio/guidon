import Link from "next/link";
import { showAi } from "@/lib/data/ai-preference";
import { isModuleVisible } from "@/lib/work/project-modules";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  FolderKanban,
  Settings,
  CheckCircle2,
  Clock,
  TrendingUp,
  FileText,
  Brain,
  Network,
  Calendar,
  Users,
} from "lucide-react";
import { canWriteProject, requireProjectAccess } from "@/lib/data/project-access";
import { getProjectStats } from "@/lib/data/project-stats";
import { dataClient } from "@/lib/data-client";
import { EditProjectDialog } from "./edit-project-dialog";
import { ProjectReport, type ProjectReportData } from "@/components/projects/project-report";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RollingNumber } from "@/components/ui/rolling-number";

/**
 * Project overview - Server Component (TODO.md §34).
 *
 * requireProjectAccess() is cached (see src/lib/data/project-access.ts), so
 * calling it again here after the layout already did costs no extra query.
 * The two data calls that ARE new - project and stats - run without a
 * client-side loading state because the whole page waits for them before
 * any HTML reaches the browser.
 */
export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: projectId } = await params;
  const t = await getTranslations("projects.detail");
  const tCommon = await getTranslations("common");
  // getProjectStats doesn't depend on requireProjectAccess's result (both
  // only need projectId), so they run concurrently instead of stats paying
  // for a second full round-trip after access resolves.
  const [access, stats] = await Promise.all([requireProjectAccess(projectId), getProjectStats(projectId)]);
  const { project } = access;
  const showRoadmap = isModuleVisible("roadmap", project.disabled_modules);
  // With the task board hidden (migration 058) its counters go too - a
  // project used as a knowledge base would only ever show "0 tasks".
  const showTasks = isModuleVisible("work", project.disabled_modules);
  // A new project: rows of zeros and an empty chart say nothing, so one next step stands in for them.
  const isEmpty = showTasks && stats.total_tasks === 0 && stats.total_phases === 0;
  // AI insights waiting for review - mostly what it learned from finished
  // tasks (lib/ai/task-learning.ts). Only people who can accept them see it.
  const pendingInsights =
    canWriteProject(access.role) && (await showAi(access.userId, project.ai_enabled)) && isModuleVisible("memory", project.disabled_modules)
      ? (
          await dataClient(access.userId)
            .from("project_memory")
            .eq("project_id", projectId)
            .eq("memory_type", "ai_insight")
            .eq("verified", false)
            .count()
        ).data ?? 0
      : 0;

  // Weekly finished tasks and workload (migration 123). Without the function
  // (not migrated yet) the report is simply left out.
  const report = showTasks && !isEmpty
    ? (await dataClient(access.userId).rpc<ProjectReportData>("project_report", { p_project_id: projectId, p_weeks: 8 })).data
    : null;

  const quickAccess = [
    {
      href: "work",
      icon: FolderKanban,
      title: t("tasksTitle"),
      description: t("tasksDescription"),
      metric: t("tasksMetric", { count: stats.total_tasks }),
      metricIcon: CheckCircle2,
    },
    {
      href: "roadmap",
      icon: TrendingUp,
      title: t("roadmapTitle"),
      description: t("roadmapDescription"),
      metric: t("roadmapMetric", { count: stats.total_phases }),
      metricIcon: Calendar,
    },
    {
      href: "context",
      icon: Network,
      title: t("contextTitle"),
      description: t("contextDescription"),
      metric: t("contextMetric", { count: stats.total_decisions }),
      metricIcon: Brain,
    },
    {
      href: "memory",
      icon: Brain,
      title: t("memoryTitle"),
      description: t("memoryDescription"),
      metric: t("memoryMetric", { count: stats.total_memory }),
      metricIcon: FileText,
    },
    {
      href: "files",
      icon: FileText,
      title: t("filesTitle"),
      description: t("filesDescription"),
      metric: t("filesMetric", { count: stats.total_files }),
      metricIcon: FileText,
    },
    {
      href: "settings",
      icon: Settings,
      title: t("settingsTitle"),
      description: t("settingsDescription"),
      metric: t("settingsMetric"),
      metricIcon: Users,
    },
  ] as const;

  return (
    <div className="container mx-auto max-w-7xl px-6 py-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <Avatar className="size-10 rounded-md">
              <AvatarImage src={project.avatar_url || undefined} alt="" className="object-cover" />
              <AvatarFallback className="rounded-md"><FolderKanban className="size-5" /></AvatarFallback>
            </Avatar>
            <h1 className="break-words text-3xl font-bold">{project.name}</h1>
            {project.project_type && (
              <Badge variant="outline">
                {tCommon("projectType", { type: project.project_type })}
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground mt-1">{project.description || t("noDescription")}</p>
        </div>
        {canWriteProject(access.role) && (
          <EditProjectDialog
            project={{ id: project.id, name: project.name, description: project.description }}
          />
        )}
      </div>

      {pendingInsights > 0 && (
        <Link
          href={`/projects/${projectId}/memory`}
          className="mb-6 flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm transition-colors hover:bg-primary/10"
        >
          <Brain className="h-4 w-4 shrink-0 text-primary" />
          <span className="flex-1">{t("pendingInsights", { count: pendingInsights })}</span>
          <span className="font-medium text-primary">{t("reviewInsights")} →</span>
        </Link>
      )}

      {isEmpty && (
        <div className="mb-8">
          <EmptyState
            icon={FolderKanban}
            title={t("emptyTitle")}
            description={t("emptyDescription")}
            action={<Button asChild><Link href={`/projects/${projectId}/work`}>{t("emptyAction")}</Link></Button>}
          />
        </div>
      )}

      {!isEmpty && (showTasks || showRoadmap) && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-8">
          {showTasks && (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("totalTasks")}</CardTitle>
                  <FolderKanban className="h-4 w-4" style={project.color ? { color: project.color } : undefined} />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold"><RollingNumber value={stats.total_tasks} /></div>
                  <p className="text-xs text-muted-foreground">{t("completedSuffix", { count: stats.completed_tasks })}</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("inProgress")}</CardTitle>
                  <Clock className="h-4 w-4" style={project.color ? { color: project.color } : undefined} />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold"><RollingNumber value={stats.in_progress_tasks} /></div>
                  <p className="text-xs text-muted-foreground">{t("activeTasks")}</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("completion")}</CardTitle>
                  <TrendingUp className="h-4 w-4" style={project.color ? { color: project.color } : undefined} />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold"><RollingNumber value={`${stats.completion_percentage}%`} /></div>
                  <p className="text-xs text-muted-foreground">{t("projectProgress")}</p>
                </CardContent>
              </Card>
            </>
          )}

          {showRoadmap && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("roadmap")}</CardTitle>
                <Calendar className="h-4 w-4" style={project.color ? { color: project.color } : undefined} />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  <RollingNumber value={`${stats.completed_phases}/${stats.total_phases}`} />
                </div>
                <p className="text-xs text-muted-foreground">{t("phasesCompleted")}</p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {report && <ProjectReport report={report} />}

      <div className="mb-8">
        <h2 className="text-xl font-semibold mb-4">{t("quickAccess")}</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {quickAccess.filter((item) => isModuleVisible(item.href, project.disabled_modules)).map((item) => (
            <Link key={item.href} href={`/projects/${projectId}/${item.href}`}>
              <Card 
                className="cursor-pointer hover:border-primary transition-colors h-full"
                style={project.color ? { '--tw-ring-color': project.color } as React.CSSProperties : undefined}
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <item.icon className="h-5 w-5" style={project.color ? { color: project.color } : undefined} />
                    {item.title}
                  </CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center text-sm text-muted-foreground">
                    <item.metricIcon className="h-4 w-4 mr-1" style={project.color ? { color: project.color } : undefined} />
                    {item.metric}
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
