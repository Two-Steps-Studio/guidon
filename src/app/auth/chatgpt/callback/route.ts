import { type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { chatGptConnection, chatGptModels, chooseModel, finishSignIn } from "@/lib/ai/chatgpt/session";
import { isDesktopLocal } from "@/lib/desktop-sync/desktop";

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * "Continue with ChatGPT" ends here, in the system browser and not in
 * Guidon's window: no session, so the one-time state is what ties it to the
 * person who started it. It says how it went; the window notices by itself.
 */
export async function GET(request: NextRequest) {
  if (!isDesktopLocal()) return new Response("Not found", { status: 404 });
  let error: Awaited<ReturnType<typeof finishSignIn>>["error"] = "failed";
  try {
    const done = await finishSignIn(request.nextUrl.searchParams);
    error = done.error;
    if (done.userId && !(await chatGptConnection(done.userId))?.model) {
      const [first] = await chatGptModels();
      if (first) await chooseModel(done.userId, first.slug);
    }
  } catch (cause) {
    // Never the cause's own text in the page. Signed in but no model yet: the settings page asks for one.
    console.error("ChatGPT sign-in:", cause instanceof Error ? cause.message : cause);
  }
  const t = await getTranslations("desktopAi");
  const text = escape(error ? t(`errors.${error}`) : t("browserDone"));
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Guidon</title><body style="font:18px/1.5 system-ui;display:grid;place-items:center;min-height:90vh;margin:0 24px;text-align:center;color-scheme:light dark"><p>${text}</p>`,
    { status: error ? 400 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }
  );
}
