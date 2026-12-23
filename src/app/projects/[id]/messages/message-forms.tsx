"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MESSAGE_MAX } from "@/lib/work/agent-messages-core";
import { deleteMessageAction, sendMessageAction } from "./actions";

export function MessageComposer({ projectId, members }: { projectId: string; members: { id: string; name: string }[] }) {
  const t = useTranslations("agentMessages");
  const [body, setBody] = useState("");
  const [to, setTo] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  const send = () => {
    if (!body.trim() || pending) return;
    startTransition(async () => {
      const result = await sendMessageAction(projectId, body, to || null).catch(() => ({ ok: false }));
      setFailed(!result.ok);
      if (result.ok) setBody("");
    });
  };

  return (
    <form className="sticky bottom-4 mt-4 space-y-2 rounded-xl border border-border bg-card p-3 shadow-sm" onSubmit={(event) => { event.preventDefault(); send(); }}>
      <Textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) send(); }}
        maxLength={MESSAGE_MAX}
        rows={2}
        placeholder={t("placeholder")}
        aria-label={t("placeholder")}
      />
      <div className="flex items-center gap-2">
        <Select aria-label={t("to")} className="h-8 w-44" value={to} onChange={(event) => setTo(event.target.value)}>
          <option value="">{t("everyone")}</option>
          {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
        </Select>
        {failed && <p role="alert" className="text-xs text-destructive">{t("failed")}</p>}
        <Button type="submit" size="sm" className="ml-auto" disabled={pending || !body.trim()}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {t("send")}
        </Button>
      </div>
    </form>
  );
}

export function DeleteMessage({ projectId, messageId }: { projectId: string; messageId: string }) {
  const t = useTranslations("agentMessages");
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="ml-auto size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      aria-label={t("delete")}
      title={t("delete")}
      disabled={pending}
      onClick={() => startTransition(async () => { await deleteMessageAction(projectId, messageId); })}
    >
      <X className="size-3.5" />
    </Button>
  );
}
