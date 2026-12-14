import { MARKDOWN_CONTENT_TYPE, withFrontmatter } from "@/lib/agent-web";
import { USE_CASES, USE_CASES_UPDATED, findUseCase } from "@/lib/use-cases";
import { SITE_URL } from "@/lib/site-url";

// Markdown twin of /for/<slug>, served at /for/<slug>.md and to agents on
// the page URL (both rewritten here by src/proxy.ts).
export const dynamicParams = false;

export function generateStaticParams() {
  return USE_CASES.map((c) => ({ slug: c.slug }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const c = findUseCase((await params).slug);
  if (!c) return new Response("Not found", { status: 404 });
  const body = withFrontmatter(c.markdown, {
    title: c.title,
    description: c.description,
    canonical: `${SITE_URL}/for/${c.slug}`,
    lastUpdated: USE_CASES_UPDATED,
  });
  return new Response(body, { headers: { "Content-Type": MARKDOWN_CONTENT_TYPE, Vary: "Accept" } });
}
