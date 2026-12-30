import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, afterEach } from "node:test";
import { ZddyProvider } from "./zddy.js";

describe("ZddyProvider", () => {
  let server: http.Server | null = null;
  const origKey = process.env.ZDDY_API_KEY;
  const origUrl = process.env.ZDDY_API_URL;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((res) => server!.close(() => res()));
      server = null;
    }
    if (origKey === undefined) delete process.env.ZDDY_API_KEY;
    else process.env.ZDDY_API_KEY = origKey;
    if (origUrl === undefined) delete process.env.ZDDY_API_URL;
    else process.env.ZDDY_API_URL = origUrl;
  });

  it("creates and releases a session against the zddy Browser Cloud API", async () => {
    const calls: string[] = [];
    server = http.createServer((req, res) => {
      calls.push(`${req.method} ${req.url}`);
      assert.equal(req.headers.authorization, "Bearer zdy_test_key");
      if (req.method === "POST" && req.url === "/v1/browsers/sessions") {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            session_id: "sess_abc123",
            ws_url: "wss://api.zddy.dev/v1/browsers/sessions/sess_abc123/connect?token=tok",
            engine: "chromium",
            vcpus: 4,
            memory_mb: 2048,
          })
        );
        return;
      }
      if (req.method === "DELETE" && req.url === "/v1/browsers/sessions/sess_abc123") {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((res) => server!.listen(0, "127.0.0.1", () => res()));
    const addr = server.address();
    assert(addr && typeof addr !== "string");

    process.env.ZDDY_API_KEY = "zdy_test_key";
    process.env.ZDDY_API_URL = `http://127.0.0.1:${addr.port}`;

    const provider = new ZddyProvider();
    const session = await provider.create();
    assert.equal(session.id, "sess_abc123");
    assert.match(session.cdpUrl, /^wss:\/\/api\.zddy\.dev\/v1\/browsers\/sessions\/sess_abc123\/connect/);
    assert.equal(session.configuration?.region, "dfw1");

    await provider.release(session.id);
    assert.deepEqual(calls, [
      "POST /v1/browsers/sessions",
      "DELETE /v1/browsers/sessions/sess_abc123",
    ]);
  });

  it("bills per second at $0.08/hr with a 1-second floor", () => {
    const provider = new ZddyProvider();
    assert.equal(provider.computeCost(0.4), Math.round((1 / 3600) * 0.08 * 1e8) / 1e8);
    assert.equal(provider.computeCost(3600), 0.08);
  });

  it("rejects unsupported residential proxy country requests", async () => {
    process.env.ZDDY_API_KEY = "zdy_test_key";
    const provider = new ZddyProvider();
    await assert.rejects(() => provider.create({ proxyCountry: "US" }), /residential proxies/i);
  });
});
