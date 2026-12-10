import { createServer, type Server } from "node:http";
import type { Redis } from "ioredis";

/**
 * Liveness endpoint for hosts that health-check a port (Railway, Fly.io). Only started
 * when PORT is set; locally the worker opens no port. Reports Redis state, because a
 * worker that can't reach Redis is alive but useless, and the host should restart it.
 */
export function startHealthServer(redis: Redis, port = Number(process.env.PORT)): Server | null {
  if (!Number.isInteger(port) || port <= 0) return null;
  const server = createServer((req, res) => {
    if (req.url !== "/healthz") {
      res.writeHead(404).end();
      return;
    }
    const ok = redis.status === "ready";
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" }).end(JSON.stringify({ ok, redis: redis.status }));
  });
  server.listen(port);
  return server;
}
