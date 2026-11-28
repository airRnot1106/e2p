import type { UserManifest } from "wxt";

export type BuildVariant = "production" | "e2e";

const permissions = ["activeTab", "scripting", "debugger", "downloads"];

const activeTabStandInForE2e = ["http://localhost/*", "http://127.0.0.1/*"];

export const createManifest = (variant: BuildVariant) => {
  const manifest: UserManifest = {
    name: "e2p",
    description: "Save the element you pick as a PDF with selectable text",
    permissions,
    action: { default_title: "Save an element as PDF" },
  };

  if (variant === "e2e") {
    manifest.host_permissions = activeTabStandInForE2e;
  }

  return manifest;
};
