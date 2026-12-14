import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site-url'
import { legalPublicationReady } from '@/lib/legal'
import { CHECKED, COMPARISONS } from '@/lib/compare'
import { USE_CASES, USE_CASES_UPDATED } from '@/lib/use-cases'

// Dates of meaningful edits to the published content. Update the affected
// routes (including document twins) when their content changes. Never use
// the build or request date, and omit the date when it is not known.
const contentDates: Partial<Record<string, string>> = {
  '/': '2026-11-08',
  '/about': '2026-11-08',
  '/contact': '2026-11-08',
  '/sandbox': '2026-11-08',
  '/developers': '2026-11-08',
  '/pricing': '2026-12-14',
  '/brand': '2026-11-08',
  '/download': '2026-11-22',
}

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_URL

  // Only include public pages that should be indexed by search engines
  const routes: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      url: `${baseUrl}/developers`,
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/about`,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/download`,
      changeFrequency: 'weekly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/sandbox`,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/contact`,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/legal/terms`,
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/legal/privacy`,
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/legal/refunds`,
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/legal/eula`,
      changeFrequency: 'yearly',
      priority: 0.2,
    },
  ]

  // HTML pages only. Agent files (llms.txt, openapi.json, *.md twins,
  // .well-known documents) are announced by llms.txt, the Link headers and
  // /.well-known/ard.json; search engines don't index them as pages.
  routes.push(
    { url: `${baseUrl}/pricing`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${baseUrl}/brand`, changeFrequency: 'monthly', priority: 0.3 },
  )

  // Comparisons (src/lib/compare.ts): the index, then one page per tool.
  for (const path of ['/compare', ...COMPARISONS.map((c) => `/compare/${c.slug}`)]) {
    routes.push({ url: `${baseUrl}${path}`, lastModified: CHECKED, changeFrequency: 'monthly', priority: 0.5 })
  }

  // "Guidon for X" pages (src/lib/use-cases.ts).
  for (const c of USE_CASES) {
    routes.push({ url: `${baseUrl}/for/${c.slug}`, lastModified: USE_CASES_UPDATED, changeFrequency: 'monthly', priority: 0.7 })
  }

  if (legalPublicationReady) routes.push({ url: `${baseUrl}/legal/cookies`, changeFrequency: 'yearly', priority: 0.2 })
  return routes.flatMap(route => {
    const { pathname } = new URL(route.url)
    if (!legalPublicationReady && pathname.startsWith('/legal/')) return []
    const lastModified = contentDates[pathname]
    return [lastModified ? { ...route, lastModified } : route]
  })
}
