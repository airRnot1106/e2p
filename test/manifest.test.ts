import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const read = (dir: string, file: string) =>
  readFileSync(`.output/${dir}/${file}`, "utf-8");

const manifest = (dir: string) => {
  const parsed: unknown = JSON.parse(read(dir, "manifest.json"));

  if (!(parsed instanceof Object)) {
    throw new TypeError(`${dir}/manifest.json is not a JSON object`);
  }

  return parsed;
};

describe("build variants", () => {
  it("the production manifest has no host_permissions", () => {
    expect(manifest("chrome-mv3")).not.toHaveProperty("host_permissions");
  });

  it("the e2e manifest is the production manifest plus localhost host_permissions only", () => {
    const e2eEntries = Object.entries(manifest("chrome-mv3-e2e"));
    const productionEntries = Object.entries(manifest("chrome-mv3"));

    expect(new Map(e2eEntries)).toStrictEqual(
      new Map([
        ...productionEntries,
        ["host_permissions", ["http://localhost/*", "http://127.0.0.1/*"]],
      ])
    );
  });

  it("the e2e build runs the same background script as the production build", () => {
    expect(read("chrome-mv3-e2e", "background.js")).toBe(
      read("chrome-mv3", "background.js")
    );
  });
});
