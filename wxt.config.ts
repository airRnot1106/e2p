import { defineConfig } from "wxt";
import { type BuildVariant, createManifest } from "./manifest";

// The e2e build keeps WXT's production mode so its bundle is byte-identical to the production one; only the manifest and output directory differ
const variant: BuildVariant = process.env.E2P_E2E === "1" ? "e2e" : "production";

export default defineConfig({
  ...(variant === "e2e" ? { outDirTemplate: "{{browser}}-mv{{manifestVersion}}-e2e" } : {}),
  manifest: () => createManifest(variant),
});
