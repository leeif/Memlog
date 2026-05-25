import { describe, expect, it, afterEach } from "vitest";

import { createDaemonServer } from "../src/server.js";

describe("P0V22 — v1 routes removed; only /healthz remains (Scenario P0V22.3)", () => {
  let server: ReturnType<typeof createDaemonServer> | undefined;

  afterEach(async () => {
    if (server) await server.close();
    server = undefined;
  });

  it("GET /healthz returns 200 { ok: true }", async () => {
    server = createDaemonServer();
    const res = await server.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  for (const path of ["/v1/raw", "/v1/tags", "/v1/digest", "/v1/dream", "/api/status", "/api/models", "/api/sources", "/api/dream"]) {
    it(`GET ${path} returns 404`, async () => {
      server = createDaemonServer();
      const res = await server.inject({ method: "GET", url: path });
      expect(res.statusCode).toBe(404);
    });
  }
});
