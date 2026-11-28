import type { UserManifest } from "wxt";

export type BuildVariant = "production" | "e2e";

const permissions = ["activeTab", "scripting", "debugger", "downloads"];

const activeTabStandInForE2e = ["http://localhost/*", "http://127.0.0.1/*"];

export function createManifest(variant: BuildVariant): UserManifest {
  return {
    name: "e2p",
    description: "Save the element you pick as a PDF with selectable text",
    permissions,
    action: { default_title: "Save an element as PDF" },
    ...(variant === "e2e" ? { host_permissions: activeTabStandInForE2e } : {}),
  };
}
