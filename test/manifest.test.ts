import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (dir: string, file: string) => readFileSync(`.output/${dir}/${file}`, "utf8");
const manifest = (dir: string) => JSON.parse(read(dir, "manifest.json"));

test("the production manifest has no host_permissions", () => {
  expect(manifest("chrome-mv3")).not.toHaveProperty("host_permissions");
});

test("the e2e manifest is the production manifest plus localhost host_permissions only", () => {
  const { host_permissions, ...rest } = manifest("chrome-mv3-e2e");
  expect(host_permissions).toEqual(["http://localhost/*", "http://127.0.0.1/*"]);
  expect(rest).toEqual(manifest("chrome-mv3"));
});

test("the e2e build runs the same background script as the production build", () => {
  expect(read("chrome-mv3-e2e", "background.js")).toBe(read("chrome-mv3", "background.js"));
});
