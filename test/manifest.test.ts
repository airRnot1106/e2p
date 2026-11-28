import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (dir: string) => JSON.parse(readFileSync(`.output/${dir}/manifest.json`, "utf8"));

test("the production manifest has no host_permissions", () => {
  expect(read("chrome-mv3")).not.toHaveProperty("host_permissions");
});

test("the e2e manifest is the production manifest plus localhost host_permissions only", () => {
  const { host_permissions, ...rest } = read("chrome-mv3-e2e");
  expect(host_permissions).toEqual(["http://localhost/*", "http://127.0.0.1/*"]);
  expect(rest).toEqual(read("chrome-mv3"));
});
