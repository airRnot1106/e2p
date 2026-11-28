#!/usr/bin/env node
import { FIXTURE_PORTS, startFixtureServer } from "./lib/fixture-server.ts";

const server = await startFixtureServer();

console.log(`serving fixtures on ports ${FIXTURE_PORTS.join(", ")}`);

const stop = async () => {
  await server.close();
  process.exit(0);
};

process.on("SIGTERM", () => {
  void stop();
});

process.on("SIGINT", () => {
  void stop();
});
