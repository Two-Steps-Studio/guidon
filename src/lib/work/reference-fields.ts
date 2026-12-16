// No imports: loaded by tests/db/desktop-sync.test.mjs (via push-core.ts) with Node's type stripping.

/** Moodboard tags are free-form but normalized: trimmed, lowercased, de-duplicated, at most 12 of 40 chars. */
export function normalizeTags(tags: string[]): string[] {
  const clean = tags.map((tag) => tag.trim().toLowerCase().slice(0, 40)).filter(Boolean);
  return Array.from(new Set(clean)).slice(0, 12);
}

/** A reference's source link, or null. Rendered as a link - only web URLs, never javascript: or data:. */
export function normalizeUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
