import { describe, expect, it } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import {
  createWorkSpherePostHandler,
  MAX_WORKSPHERE_REQUEST_BYTES,
  WorkSphereUserRateLimiter,
} from "../../lib/pilot/worksphereApi";

function request(body: string): Request {
  return new Request("http://localhost/api/worksphere", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

function dependencies(authenticate: () => Promise<string | null>) {
  return {
    authenticate,
    loadLedger: async () => createEmptyLedger(),
    generate: null,
  };
}

describe("WorkSphere API request protections", () => {
  it("rejects signed-out requests", async () => {
    const handler = createWorkSpherePostHandler(dependencies(async () => null));
    const response = await handler(request("{}"));

    expect(response.status).toBe(401);
  });

  it("rejects requests over the streaming body size limit", async () => {
    const handler = createWorkSpherePostHandler(dependencies(async () => "user-1"));
    const response = await handler(request(JSON.stringify({
      question: "x".repeat(MAX_WORKSPHERE_REQUEST_BYTES + 100),
      period: "day",
      selectedDate: "2026-12-11",
    })));

    expect(response.status).toBe(413);
  });

  it("limits rapid requests per authenticated user and resets after the window", async () => {
    let now = 1_000;
    const limiter = new WorkSphereUserRateLimiter(1, 60_000, () => now);
    const handler = createWorkSpherePostHandler(
      dependencies(async () => "user-1"),
      limiter,
    );
    const body = JSON.stringify({
      question: "How much did I sell?",
      period: "day",
      selectedDate: "2026-12-11",
    });

    expect((await handler(request(body))).status).toBe(200);
    expect((await handler(request(body))).status).toBe(429);
    now += 60_001;
    expect((await handler(request(body))).status).toBe(200);
  });

  it("rejects extra client-supplied data instead of accepting ledger records", async () => {
    const handler = createWorkSpherePostHandler(dependencies(async () => "user-1"));
    const response = await handler(request(JSON.stringify({
      question: "How much did I sell?",
      period: "day",
      selectedDate: "2026-12-11",
      ledger: { sales: [] },
    })));

    expect(response.status).toBe(400);
  });
});
