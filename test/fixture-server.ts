import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { FIXTURES_DIR, PRIMARY_ORIGIN, SECONDARY_ORIGIN } from "./oracle/fixture.ts";

export const FIXTURE_PORTS = [PRIMARY_ORIGIN, SECONDARY_ORIGIN].map((origin) => Number(new URL(origin).port));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".png": "image/png",
  ".json": "application/json",
};

export type FixtureServer = { readonly close: () => Promise<void> };

function listen(port: number): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = path.join(FIXTURES_DIR, path.normalize(pathname));
    if (!file.startsWith(FIXTURES_DIR + path.sep) || !existsSync(file) || statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) =>
      reject(e.code === "EADDRINUSE" ? new Error(`fixture server: port ${port} is already in use`) : e),
    );
    server.listen(port, () => resolve(server));
  });
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const servers = await Promise.all(FIXTURE_PORTS.map(listen));
  return {
    close: () =>
      Promise.all(
        servers.map((s) => {
          const closed = new Promise<void>((r) => s.close(() => r()));
          s.closeAllConnections();
          return closed;
        }),
      ).then(() => undefined),
  };
}
