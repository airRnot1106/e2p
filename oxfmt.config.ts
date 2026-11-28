import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    ".github/workflows/pullfrog.yml",
    ".claude/skills/verify-e2p/fixtures/**",
  ],
});
