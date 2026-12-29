export type ByteRange = { start: number; end: number };

const RANGE = /^bytes=(\d*)-(\d*)$/;

/** One plain range ("bytes=0-", "bytes=-500"); a list of ranges is not supported. */
export function isByteRange(header: string | null | undefined): header is string {
  return RANGE.test(header ?? "") && header !== "bytes=-";
}

/** The bytes a Range header asks for, or null for "send the whole file" (no header, not valid, outside the file). */
export function parseByteRange(header: string | null | undefined, size: number): ByteRange | null {
  if (!isByteRange(header)) return null;
  const [, from, to] = RANGE.exec(header)!;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}
