/** When the last review was finished (ms) - decides what counts as news in the next one. */
export const REVIEW_COOKIE = "guidon_review_at";

export function rememberReview() {
  document.cookie = `${REVIEW_COOKIE}=${Date.now()}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
