import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarkdownPage } from "@/components/layout/markdown-page";
import { USE_CASES, findUseCase } from "@/lib/use-cases";
import { publicOpenGraph } from "@/lib/public-open-graph";

export const dynamicParams = false;

export function generateStaticParams() {
  return USE_CASES.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const c = findUseCase((await params).slug);
  if (!c) return {};
  return {
    title: { absolute: `${c.title} | Guidon` },
    description: c.description,
    alternates: { canonical: `/for/${c.slug}`, types: { "text/markdown": `/for/${c.slug}.md` } },
    openGraph: publicOpenGraph(`/for/${c.slug}`),
  };
}

export default async function UseCasePage({ params }: { params: Promise<{ slug: string }> }) {
  const c = findUseCase((await params).slug);
  if (!c) notFound();
  return <MarkdownPage markdown={c.markdown} shot={c.shot} />;
}
