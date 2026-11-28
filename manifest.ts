import type { UserManifest } from "wxt";

export type BuildVariant = "production" | "e2e";

const permissions = ["activeTab", "scripting", "debugger", "downloads"];

// Playwright cannot press the toolbar button, so the e2e build stands in for activeTab with access to the localhost fixture servers
const e2eHostPermissions = ["http://localhost/*", "http://127.0.0.1/*"];

export function createManifest(variant: BuildVariant): UserManifest {
  return {
    name: "e2p",
    description: "Save the element you pick as a PDF with selectable text",
    permissions,
    action: { default_title: "Save an element as PDF" },
    ...(variant === "e2e" ? { host_permissions: e2eHostPermissions } : {}),
  };
}
