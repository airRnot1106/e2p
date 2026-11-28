import { defineConfig } from "wxt";
import { createManifest } from "./manifest";

export default defineConfig({
  manifest: ({ mode }) => createManifest(mode),
});
