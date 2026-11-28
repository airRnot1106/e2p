import { describe, expect, it } from "vitest";

import { createManifest } from "../manifest";

describe(createManifest, () => {
  it("gives the production build no host_permissions", () => {
    expect(createManifest("production")).not.toHaveProperty("host_permissions");
  });

  it("gives the e2e build the production manifest plus localhost host_permissions only", () => {
    expect(createManifest("e2e")).toStrictEqual({
      ...createManifest("production"),
      host_permissions: ["http://localhost/*", "http://127.0.0.1/*"],
    });
  });

  it("asks for the four permissions the extension uses", () => {
    expect(createManifest("production").permissions).toStrictEqual([
      "activeTab",
      "scripting",
      "debugger",
      "downloads",
    ]);
  });
});
