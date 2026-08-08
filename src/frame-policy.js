const BASE_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-downloads";

/**
 * Localhost apps need their real origin so their routing and JavaScript work —
 * and each app now has its own: the per-app proxy origin the server published
 * on the page. Files and rendered Markdown do not: An opaque iframe origin
 * prevents them from reading sibling files served by the artifact route.
 */
export function framePolicy(page, defaultOrigin) {
  const keepsOrigin = page?.kind === "url";
  const origin = (keepsOrigin && page.artifactOrigin) || defaultOrigin;
  return {
    sandbox: keepsOrigin ? `${BASE_SANDBOX} allow-same-origin` : BASE_SANDBOX,
    incomingOrigin: keepsOrigin ? origin : "null",
    targetOrigin: keepsOrigin ? origin : "*",
  };
}
