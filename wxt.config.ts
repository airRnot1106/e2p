import { defineConfig } from "wxt";
import type { UserConfig } from "wxt";

import { createManifest } from "./manifest";
import type { BuildVariant } from "./manifest";

const variant: BuildVariant =
  process.env.E2P_E2E === "1" ? "e2e" : "production";

const config: UserConfig = {
  manifest: () => createManifest(variant),
};

if (variant === "e2e") {
  config.outDirTemplate = "{{browser}}-mv{{manifestVersion}}-e2e";
}

export default defineConfig(config);
