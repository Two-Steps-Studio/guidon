import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Bot, CreditCard, FolderKanban, Monitor, Plus, Settings, Users } from "lucide-react";
import { canManageOrg, requireOrgAccess } from "@/lib/data/org-access";
import { createClient } from "@/lib/supabase-server";
import { getCurrentUser } from "@/lib/data/current-user";
import { hasDirectDatabase } from "@/lib/db/pool";
import { withUser } from "@/lib/db/session";
import { effectiveOrgProjectLimit, getOrgPlanLimits, isHostedProjectLimitReached, hostedProjectLimitMessage } from "@/lib/limits";
import { PaymentIssueBanner } from "@/components/billing/payment-issue-banner";
import { AppShell } from "@/components/layout/app-shell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { CreateProjectDialog } from "./create-project-dialog";
import { OrgAvatarUpload } from "./org-avatar-upload";
import type { Project } from "@/types/project";

export default async function OrganizationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: orgId } = await params;
  const t = await getTranslations("organizations.detail");
  const locale = await getLocale();
  const tCommon = await getTranslations("organizations.common");
  const [access, user] = await Promise.all([requireOrgAccess(orgId), getCurrentUser()]);
  const { organization } = access;

  let projects: Project[];

  if (hasDirectDatabase()) {
    const result = await withUser(access.userId, ({ query }) =>
      query("SELECT * FROM projects WHERE organization_id = $1 ORDER BY created_at DESC", [orgId])
    );
    projects = result.rows;
  } else {
    const supabase = await createClient();
    const { data: projectsData } = await supabase
      .from("projects")
      .select("*")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false });

    projects = (projectsData ?? []) as Project[];
  }

  const [projectLimit, planLimits] = await Promise.all([
    effectiveOrgProjectLimit(orgId, organization.project_limit),
    hasDirectDatabase() ? null : getOrgPlanLimits(orgId),
  ]);
  const limitReached = isHostedProjectLimitReached(projects.length, projectLimit);

  return (
    <AppShell user={user}>
      <div className="container mx-auto max-w-7xl px-6 py-8">
        {/* Wraps on phones: the action buttons drop below the title instead
            of pushing the whole page wider than the screen. */}
        <div className="mb-8 flex flex-wrap items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/organizations" aria-label={t("backToOrganizations")}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <OrgAvatarUpload
            orgId={orgId}
            name={organization.name}
            avatarUrl={organization.avatar_url}
            canEdit={canManageOrg(access.role)}
          />
          <div className="min-w-0 flex-1 basis-40">
            <h1 className="break-words text-2xl font-bold sm:text-3xl">{organization.name}</h1>
            <p className="text-muted-foreground">{organization.description || tCommon("noDescription")}</p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Button variant="outline" asChild>
              <Link href={`/organizations/${orgId}/members`}>
                <Users className="h-4 w-4 mr-2" />
                {t("members")}
              </Link>
            </Button>
            <Button variant="outline" asChild>
              {/* The wall-screen view: opens in its own tab, to be left on a TV. */}
              <Link href={`/organizations/${orgId}/screen`} target="_blank" rel="noopener">
                <Monitor className="h-4 w-4 mr-2" />
                {t("screen")}
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href={`/organizations/${orgId}/billing`}>
                <CreditCard className="h-4 w-4 mr-2" />
                {t("billing")}
              </Link>
            </Button>
            {canManageOrg(access.role) && (
              <Button variant="outline" asChild>
                <Link href={`/organizations/${orgId}/ai-accounts`}>
                  <Bot className="h-4 w-4 mr-2" />
                  {t("aiAccounts")}
                </Link>
              </Button>
            )}
            {canManageOrg(access.role) && (
              <Button variant="outline" asChild>
                <Link href={`/organizations/${orgId}/settings`}>
                  <Settings className="h-4 w-4 mr-2" />
                  {t("settings")}
                </Link>
              </Button>
            )}
          </div>
        </div>

        {planLimits && (
          <PaymentIssueBanner
            payment={planLimits.payment}
            billingHref={canManageOrg(access.role) ? `/organizations/${orgId}/billing` : undefined}
            className="mb-6"
          />
        )}

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{t("projects")}</h2>
          {!limitReached && <CreateProjectDialog orgId={orgId} orgName={organization.name} />}
        </div>

        {limitReached && (
          <Card className="mb-6 border-dashed">
            <CardContent className="py-4 text-sm text-muted-foreground">
              {hostedProjectLimitMessage(projectLimit)}
            </CardContent>
          </Card>
        )}

        {projects.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <FolderKanban className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">{t("noProjectsTitle")}</h3>
              <p className="text-muted-foreground text-center mb-4">
                {t("noProjectsDescription")}
              </p>
              {!limitReached && (
                <CreateProjectDialog
                  orgId={orgId}
                  orgName={organization.name}
                  trigger={
                    <Button>
                      <Plus className="h-4 w-4 mr-2" />
                      {t("createProject")}
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <Link key={project.id} href={`/projects/${project.id}`}>
                <Card className="cursor-pointer hover:border-primary transition-colors h-full">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Avatar className="h-5 w-5 rounded-sm">
                        <AvatarImage src={project.avatar_url || undefined} alt={project.name} className="object-cover" />
                        <AvatarFallback className="rounded-sm bg-transparent">
                          <FolderKanban className="h-5 w-5" />
                        </AvatarFallback>
                      </Avatar>
                      {project.name}
                    </CardTitle>
                    <CardDescription>{project.description || tCommon("noDescription")}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center justify-end text-sm">
                      <span className="text-muted-foreground">
                        {new Date(project.created_at).toLocaleDateString(locale)}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
