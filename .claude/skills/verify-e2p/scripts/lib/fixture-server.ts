import { once } from "node:events";
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";

export const FIXTURES_DIR = path.resolve(import.meta.dirname, "../../fixtures");
export const PRIMARY_ORIGIN = "http://localhost:8001";
export const SECONDARY_ORIGIN = "http://127.0.0.1:8002";

export const fixtureUrl = (name: string) => `${PRIMARY_ORIGIN}/${name}`;

export const FIXTURE_PORTS = [PRIMARY_ORIGIN, SECONDARY_ORIGIN].map((origin) =>
  Number(new URL(origin).port)
);

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".webm", "video/webm"],
  [".png", "image/png"],
  [".json", "application/json"],
]);

export interface FixtureServer {
  readonly close: () => Promise<void>;
}

const isAddressInUse = (error: Error) =>
  "code" in error && error.code === "EADDRINUSE";

const listen = async (port: number) => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url ?? "/", "http://x").pathname
    );

    const file = path.join(FIXTURES_DIR, path.normalize(pathname));

    if (
      !file.startsWith(FIXTURES_DIR + path.sep) ||
      !existsSync(file) ||
      statSync(file).isDirectory()
    ) {
      res.writeHead(404).end();

      return;
    }

    res.writeHead(200, {
      "content-type":
        MIME.get(path.extname(file)) ?? "application/octet-stream",
    });
    createReadStream(file).pipe(res);
  });

  server.listen(port);

  try {
    await once(server, "listening");
  } catch (error) {
    if (error instanceof Error && isAddressInUse(error)) {
      throw new Error(`fixture server: port ${port} is already in use`, {
        cause: error,
      });
    }

    throw error;
  }

  return server;
};

const closeServer = async (server: http.Server) => {
  const closed = once(server, "close");

  server.close();
  server.closeAllConnections();
  await closed;
};

export const startFixtureServer = async () => {
  const servers = await Promise.all(FIXTURE_PORTS.map(listen));

  const fixtureServer: FixtureServer = {
    close: async () => {
      await Promise.all(servers.map(closeServer));
    },
  };

  return fixtureServer;
};
