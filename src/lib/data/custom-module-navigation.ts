import "server-only";

/**
 * Custom modules (Marketplace, My modules, a project's Modules tab) stay
 * out of navigation until they are ready, in every mode - the cloud, the
 * Desktop app's local copy and self-hosted. Set
 * GUIDON_SHOW_CUSTOM_MODULE_NAVIGATION=true to show them; the pages still
 * work by link either way.
 */
export function showCustomModuleNavigation(): boolean {
  return process.env.GUIDON_SHOW_CUSTOM_MODULE_NAVIGATION === "true";
}
