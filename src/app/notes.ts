// A reading note as markup: one sentence, and when there is more, a native disclosure
// (<details><summary>), so the rest opens by tap or keyboard with no hover. Shared by the composer
// (geography and dataset notes) and the sources page. Pure string building; text is escaped.

const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** `summary` alone as a paragraph, or `summary` as the disclosure's label with `detail` inside it. */
export function noteHtml(summary: string, detail: string | undefined, className: string): string {
  if (!detail) return `<p class="${className}">${esc(summary)}</p>`
  return `<details class="${className}"><summary>${esc(summary)}</summary><p>${esc(detail)}</p></details>`
}
