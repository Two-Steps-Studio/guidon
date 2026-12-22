"use client";
import { CopyStateIcon } from "@/components/ui/copy-state-icon";

import { useSafeActionState } from "@/lib/forms/use-safe-action-state";

import { confirmAction } from "@/components/ui/confirm-action";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, Send, Trash2, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { detectWebhookFormat } from "@/lib/webhooks/formats";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { WEBHOOK_EVENTS, type WebhookEventType } from "@/lib/webhooks/events";
import type { OrganizationWebhook } from "@/lib/data/organization-webhooks";
import {
  createWebhook,
  deleteWebhook,
  listWebhookDeliveries,
  retryWebhookDelivery,
  sendTestWebhook,
  setWebhookEnabled,
  type CreateWebhookState,
  type WebhookDeliveryView,
} from "./webhook-actions";
import { submitKeepingValues } from "@/lib/forms/submit-keeping-values";

const EVENT_LABEL_KEYS: Record<WebhookEventType, "eventCreated" | "eventStatusChanged" | "eventCompleted" | "eventModuleAutomation"> = {
  "task.created": "eventCreated",
  "task.status_changed": "eventStatusChanged",
  "task.completed": "eventCompleted",
  "module.automation": "eventModuleAutomation",
};

const initialState: CreateWebhookState = { error: null, secret: null };

export function WebhooksSection({
  organizationId,
  webhooks,
  maxWebhooks,
  allowHttp,
}: {
  organizationId: string;
  webhooks: OrganizationWebhook[];
  maxWebhooks: number;
  /** Self-hosted installs may target http:// and internal hosts. */
  allowHttp: boolean;
}) {
  const t = useTranslations("organizations.settings.webhooks");
  const [adding, setAdding] = useState(false);
  const [state, formAction, saving] = useSafeActionState(createWebhook.bind(null, organizationId), initialState);

  // Close the form once a webhook is created; the secret is then shown above
  // the list. Adjusted during render, same pattern as AiSettingsForm.
  const [reactedTo, setReactedTo] = useState(state);
  if (state !== reactedTo) {
    setReactedTo(state);
    if (state.secret) setAdding(false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Webhook className="h-5 w-5" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.secret && reactedTo === state && <SecretNotice secret={state.secret} />}

        {webhooks.length === 0 && !adding && <p className="text-sm text-muted-foreground">{t("empty")}</p>}

        {webhooks.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border">
            {webhooks.map((webhook) => (
              <WebhookRow key={webhook.id} organizationId={organizationId} webhook={webhook} />
            ))}
          </ul>
        )}

        {adding ? (
          <form onSubmit={(event) => submitKeepingValues(event, formAction)} className="space-y-3 rounded-md border border-border p-3">
            <div className="space-y-1">
              <Label htmlFor="webhook-url">{t("urlLabel")}</Label>
              <Input
                id="webhook-url"
                name="url"
                type="url"
                inputMode="url"
                placeholder={allowHttp ? "http://ci.internal:8080/guidon" : "https://example.com/guidon-webhook"}
                required
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">{allowHttp ? t("urlHintSelfHosted") : t("urlHintCloud")}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="webhook-description">{t("descriptionLabel")}</Label>
              <Input id="webhook-description" name="description" maxLength={200} placeholder={t("descriptionPlaceholder")} />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">{t("eventsLabel")}</legend>
              {WEBHOOK_EVENTS.map((event) => (
                <label key={event} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="events" value={event} defaultChecked className="h-4 w-4 accent-primary" />
                  {t(EVENT_LABEL_KEYS[event])}
                  <code className="hidden text-xs text-muted-foreground sm:inline">{event}</code>
                </label>
              ))}
            </fieldset>
            {state.error && (
              <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {state.error}
              </div>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? t("saving") : t("save")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button type="button" variant="outline" onClick={() => setAdding(true)} disabled={webhooks.length >= maxWebhooks}>
            {t("add")}
          </Button>
        )}
        {webhooks.length >= maxWebhooks && <p className="text-xs text-muted-foreground">{t("limit", { max: maxWebhooks })}</p>}

        <p className="text-xs text-muted-foreground">{t("signatureHint")}</p>
      </CardContent>
    </Card>
  );
}

function SecretNotice({ secret }: { secret: string }) {
  const t = useTranslations("organizations.settings.webhooks");
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3">
      <p className="text-sm font-medium">{t("secretTitle")}</p>
      <p className="text-xs text-muted-foreground">{t("secretHint")}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 text-xs">{secret}</code>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(secret).then(() => setCopied(true));
          }}
          aria-label={t("copySecret")}
        >
          <CopyStateIcon copied={copied} className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function WebhookRow({ organizationId, webhook }: { organizationId: string; webhook: OrganizationWebhook }) {
  const t = useTranslations("organizations.settings.webhooks");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = (action: () => Promise<{ error: string | null; status?: number | null }>, successText?: (status: number | null) => string) => {
    setMessage(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) setMessage({ ok: false, text: result.error });
      else if (successText) setMessage({ ok: true, text: successText(result.status ?? null) });
    });
  };

  const format = detectWebhookFormat(webhook.url);
  const lastOk = webhook.last_status !== null && webhook.last_status >= 200 && webhook.last_status < 300 && !webhook.last_error;

  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-48 flex-1">
          <p className={cn("truncate font-mono text-sm", !webhook.enabled && "text-muted-foreground line-through")} title={webhook.url}>
            {webhook.url}
          </p>
          {webhook.description && <p className="text-xs text-muted-foreground">{webhook.description}</p>}
          <div className="mt-1 flex flex-wrap gap-1">
            {format !== "guidon" && (
              <Badge variant="secondary" className="text-[10px]" title={t("nativeFormatHint")}>
                {format === "discord" ? "Discord" : "Slack"}
              </Badge>
            )}
            {webhook.events.map((event) => (
              <Badge key={event} variant="outline" className="font-mono text-[10px]">
                {event}
              </Badge>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <label className="mr-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={webhook.enabled}
              disabled={pending}
              onChange={(event) => {
                const enabled = event.target.checked;
                run(() => setWebhookEnabled(organizationId, webhook.id, enabled));
              }}
              role="switch"
              className="switch"
            />
            {t("enabled")}
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(
                () => sendTestWebhook(organizationId, webhook.id),
                (status) => t("testDelivered", { status: status ?? "-" })
              )
            }
          >
            <Send className="h-3.5 w-3.5" />
            {t("test")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            aria-label={t("delete")}
            onClick={async () => {
              if (await confirmAction(t("deleteConfirm"))) run(() => deleteWebhook(organizationId, webhook.id));
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {webhook.last_delivery_at ? (
          <>
            <span className={cn("mr-1 inline-block h-2 w-2 rounded-full", lastOk ? "bg-success" : "bg-danger")} aria-hidden />
            {t("lastDelivery", {
              // UTC, and said so: this is rendered on the server first, which can't know the viewer's zone.
              when: `${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(
                new Date(webhook.last_delivery_at)
              )} UTC`,
              status: webhook.last_status ?? "-",
            })}
            {webhook.last_error && <span className="text-destructive"> · {webhook.last_error}</span>}
          </>
        ) : (
          t("neverDelivered")
        )}
      </p>

      {message && (
        <p role="status" className={cn("text-xs", message.ok ? "text-success" : "text-destructive")}>
          {message.text}
        </p>
      )}

      <DeliveryHistory organizationId={organizationId} webhookId={webhook.id} />
    </li>
  );
}

/**
 * The webhook's latest deliveries (migration 089): each event, its attempts,
 * when it's tried next, and Retry for one that failed or is waiting.
 * Loaded when opened, not with the settings page.
 */
function DeliveryHistory({ organizationId, webhookId }: { organizationId: string; webhookId: string }) {
  const t = useTranslations("organizations.settings.webhooks");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  const load = () =>
    startTransition(async () => {
      const result = await listWebhookDeliveries(organizationId, webhookId);
      setError(result.error);
      setDeliveries(result.deliveries);
    });

  return (
    <details
      className="text-xs"
      onToggle={(event) => {
        const isOpen = (event.currentTarget as HTMLDetailsElement).open;
        setOpen(isOpen);
        if (isOpen && deliveries === null) load();
      }}
    >
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("history")}</summary>
      {open && (
        <div className="mt-2 space-y-2" aria-busy={pending}>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {deliveries?.length === 0 && <p className="text-muted-foreground">{t("historyEmpty")}</p>}
          {deliveries && deliveries.length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {deliveries.map((delivery) => (
                <li key={delivery.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
                  <span
                    className={cn(
                      "inline-block h-2 w-2 shrink-0 rounded-full",
                      delivery.status === "succeeded" ? "bg-success" : delivery.status === "failed" ? "bg-danger" : "bg-warning"
                    )}
                    aria-hidden
                  />
                  <span className="font-mono">{delivery.event_type}</span>
                  <span className="text-muted-foreground">{when(delivery.created_at)}</span>
                  <span>
                    {delivery.status === "succeeded"
                      ? t("deliverySucceeded")
                      : delivery.status === "failed"
                        ? t("deliveryFailed")
                        : delivery.next_attempt_at
                          ? t("deliveryRetrying", { when: when(delivery.next_attempt_at) })
                          : t("deliveryPending")}
                  </span>
                  <span className="text-muted-foreground">
                    {t("deliveryAttempts", { count: delivery.attempts, status: delivery.last_status ?? "-" })}
                  </span>
                  {delivery.last_error && delivery.status !== "succeeded" && (
                    <span className="w-full break-words text-destructive">{delivery.last_error}</span>
                  )}
                  {delivery.status !== "succeeded" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="ml-auto h-7"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const result = await retryWebhookDelivery(organizationId, delivery.id);
                          if (result.error) setError(result.error);
                          const fresh = await listWebhookDeliveries(organizationId, webhookId);
                          setDeliveries(fresh.deliveries);
                        })
                      }
                    >
                      {t("retry")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Button type="button" size="sm" variant="ghost" className="h-7" disabled={pending} onClick={load}>
            {t("refreshHistory")}
          </Button>
        </div>
      )}
    </details>
  );
}
