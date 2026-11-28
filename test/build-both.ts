import { execFileSync } from "node:child_process";

export default function setup() {
  execFileSync("pnpm", ["build"], { stdio: "inherit" });
  execFileSync("pnpm", ["build:e2e"], { stdio: "inherit" });
}
