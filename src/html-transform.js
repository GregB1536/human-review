// Match only the tag itself: injection adds no whitespace, so stripping must
// not eat any either, or open→save would not round-trip byte-identically.
const SDK_TAG_RE = /<script[^>]*\bdata-eh-sdk\b[^>]*><\/script>/gi;
// Earlier versions injected a <base> and a route-restore script into localhost
// pages. Those pages now render from their own proxy origin and need neither,
// but stripSdk still removes both so an old saved file round-trips clean.
const SDK_BASE_RE = /<base[^>]*\bdata-eh-sdk\b[^>]*>/gi;
const SDK_ROUTE_RE = /<script[^>]*\bdata-eh-route\b[^>]*>[\s\S]*?<\/script>/gi;

/**
 * Add the review bootstrap tag. Everything else about the artifact is left
 * byte-identical, so the saved file renders the same standalone.
 */
export function injectSdk(html, key, { src = `/sdk.js?key=${encodeURIComponent(key)}` } = {}) {
  const clean = stripSdk(html);
  const escapedSrc = String(src).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const tag = `<script data-eh-sdk type="module" src="${escapedSrc}"></script>`;
  // No added whitespace: the SDK compares the live DOM against the on-disk file
  // to detect self-rendering pages, and a stray newline would read as an edit.
  // Inject before the LAST closing tag — an inline script may legally contain
  // the literal string "</body>", and only the final one closes the document.
  const injected = injectBeforeLast(clean, /<\/body\s*>/gi, tag) ?? injectBeforeLast(clean, /<\/html\s*>/gi, tag);
  return injected ?? `${clean}${tag}`;
}

function injectBeforeLast(html, closeRe, tag) {
  let last = -1;
  let match;
  while ((match = closeRe.exec(html))) last = match.index;
  if (last === -1) return null;
  return `${html.slice(0, last)}${tag}${html.slice(last)}`;
}

/** Remove any injected tag, so a file saved with one never keeps it. */
export function stripSdk(html) {
  return String(html).replace(SDK_TAG_RE, "").replace(SDK_BASE_RE, "").replace(SDK_ROUTE_RE, "");
}

export function hasSdk(html) {
  SDK_TAG_RE.lastIndex = 0;
  return SDK_TAG_RE.test(String(html));
}
