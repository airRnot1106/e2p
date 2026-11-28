import { defineConfig } from "wxt";
import { type BuildVariant, createManifest } from "./manifest";

const variant: BuildVariant = process.env.E2P_E2E === "1" ? "e2e" : "production";

export default defineConfig({
  ...(variant === "e2e" ? { outDirTemplate: "{{browser}}-mv{{manifestVersion}}-e2e" } : {}),
  manifest: () => createManifest(variant),
});
