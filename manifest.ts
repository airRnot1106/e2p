import type { UserManifest } from "wxt";

export type BuildVariant = "production" | "e2e";

const permissions = ["activeTab", "scripting", "debugger", "downloads"];

export const ICON_SIZES = [16, 32, 48, 128] as const;

const icons = Object.fromEntries(
  ICON_SIZES.map((size) => [size, `icon/${size}.png`])
);

const activeTabStandInForE2e = ["http://localhost/*", "http://127.0.0.1/*"];

export const createManifest = (variant: BuildVariant) => {
  const manifest: UserManifest = {
    name: "e2p",
    description: "Save the element you pick as a PDF with selectable text",
    permissions,
    icons,
    action: { default_title: "Save an element as PDF", default_icon: icons },
  };

  if (variant === "e2e") {
    manifest.host_permissions = activeTabStandInForE2e;
  }

  return manifest;
};
