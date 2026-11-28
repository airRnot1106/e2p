import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import playwright from "ultracite/oxlint/playwright";
import vitest from "ultracite/oxlint/vitest";

export default defineConfig({
  env: core.env,
  extends: [core, vitest, playwright, landmines, antiSlop],
  ignorePatterns: core.ignorePatterns,
  jsPlugins: landmines.jsPlugins,
  options: { typeAware: true, typeCheck: true },
});
