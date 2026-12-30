import type { ProviderClient, ProviderSession, SessionOptions } from "../types.js";
import { SessionCreationError } from "../types.js";
import { requireEnv } from "../utils/env.js";
import { msSince, nowNs } from "../utils/time.js";

// zddy Browser Cloud provider for The Browser Arena.
// Hardware-isolated Chromium microVMs in dfw1 (Dallas, TX) with per-second billing.
// API docs: https://docs.zddy.dev/browser/
export class ZddyProvider implements ProviderClient {
  readonly name = "ZDDY";
  readonly proxyUnsupportedReason =
    "zddy Browser Cloud runs direct datacenter egress in dfw1 without built-in country-targeted residential proxies";
  private base = (process.env.ZDDY_API_URL || "https://api.zddy.dev").replace(/\/+$/, "");

  // Pro+ list price: $0.08/hr billed per second (1-second increments, no 1-minute minimum).
  // Starter list price is $0.10/hr. See https://zddy.dev/pricing/
  computeCost(seconds: number): number {
    const perHour = 0.08;
    const billedSeconds = Math.max(1, Math.ceil(seconds));
    return Math.round((billedSeconds / 3600) * perHour * 1e8) / 1e8;
  }

  private headers() {
    return {
      Authorization: `Bearer ${requireEnv("ZDDY_API_KEY")}`,
      "Content-Type": "application/json",
    };
  }

  async create(opts?: SessionOptions): Promise<ProviderSession> {
    if (opts?.proxyCountry) throw new Error(this.proxyUnsupportedReason);

    const r = await fetch(`${this.base}/v1/browsers/sessions`, {
      method: "POST",
      headers: this.headers(),
      body: "{}",
      signal: AbortSignal.timeout(45_000),
    });
    if (!r.ok) throw new Error(`zddy create ${r.status}: ${await r.text()}`);

    const j = (await r.json()) as {
      session_id?: string;
      ws_url?: string;
      engine?: string;
      vcpus?: number;
      memory_mb?: number;
    };

    if (!j.session_id || !j.ws_url) {
      const reason = "zddy: missing session_id or ws_url";
      if (!j.session_id) throw new Error(reason);
      const releaseStart = nowNs();
      try {
        await this.release(j.session_id);
      } catch (error) {
        throw new SessionCreationError(
          reason,
          j.session_id,
          error instanceof Error ? error.message : String(error),
          null
        );
      }
      throw new SessionCreationError(reason, j.session_id, null, msSince(releaseStart));
    }

    return {
      id: j.session_id,
      cdpUrl: j.ws_url,
      configuration: {
        region: "dfw1",
        ...(j.engine ? { engine: j.engine } : {}),
        ...(j.vcpus ? { vcpus: j.vcpus } : {}),
        ...(j.memory_mb ? { memory_mb: j.memory_mb } : {}),
      },
    };
  }

  async release(id: string): Promise<void> {
    const r = await fetch(`${this.base}/v1/browsers/sessions/${id}`, {
      method: "DELETE",
      headers: this.headers(),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok && r.status !== 404) {
      throw new Error(`zddy release ${r.status}: ${await r.text()}`);
    }
  }
}
