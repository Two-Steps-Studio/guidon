import type { Metadata } from "next";
import { MarkdownPage } from "@/components/layout/markdown-page";

// One title and one robots tag: without this file Next's default 404 added its
// own <title> next to the layout's, and the layout's "index, follow" next to
// the injected noindex.
export const metadata: Metadata = {
  title: { absolute: "Page not found | Guidon" },
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <MarkdownPage
      markdown={`# Page not found

There is no page at this address. It may be mistyped, or the page may have moved.

- [Home](/) - what Guidon is and what it does
- [Pricing](/pricing)
- [Compare Guidon](/compare) with Jira, Linear, Notion and others
- [Developers](/developers) - the API and MCP server
`}
    />
  );
}
