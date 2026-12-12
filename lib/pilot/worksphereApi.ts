import type { LedgerPeriod, LedgerSummaryInput } from "./ledger";
import {
  answerWithWorkSphereAi,
  WorkSphereGeminiGenerator,
} from "./worksphereAi";

export const MAX_WORKSPHERE_REQUEST_BYTES = 8 * 1024;
export const MAX_WORKSPHERE_QUESTION_LENGTH = 500;
const RATE_LIMIT_REQUESTS = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_USERS = 10_000;

export interface WorkSphereRouteDependencies {
  authenticate(): Promise<string | null>;
  loadLedger(userId: string): Promise<LedgerSummaryInput>;
  generate: WorkSphereGeminiGenerator | null;
}

interface WorkSphereRequest {
  question: string;
  period: LedgerPeriod;
  selectedDate: string;
}

export class WorkSphereUserRateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = RATE_LIMIT_REQUESTS,
    private readonly windowMs = RATE_LIMIT_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  consume(userId: string): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const currentTime = this.now();
    let window = this.windows.get(userId);

    if (!window || window.resetAt <= currentTime) {
      if (this.windows.size >= MAX_RATE_LIMIT_USERS) this.removeExpired(currentTime);
      if (this.windows.size >= MAX_RATE_LIMIT_USERS) {
        const oldestUserId = this.windows.keys().next().value;
        if (oldestUserId !== undefined) this.windows.delete(oldestUserId);
      }
      window = { count: 0, resetAt: currentTime + this.windowMs };
      this.windows.set(userId, window);
    }

    if (window.count >= this.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - currentTime) / 1000)),
      };
    }

    window.count += 1;
    return { allowed: true };
  }

  private removeExpired(currentTime: number): void {
    for (const [userId, window] of this.windows) {
      if (window.resetAt <= currentTime) this.windows.delete(userId);
    }
  }
}

export function createWorkSpherePostHandler(
  dependencies: WorkSphereRouteDependencies,
  rateLimiter = new WorkSphereUserRateLimiter(),
): (request: Request) => Promise<Response> {
  return async (request) => {
    let userId: string | null;
    try {
      userId = await dependencies.authenticate();
    } catch {
      return jsonResponse({ error: "WorkSphere is unavailable." }, 503);
    }
    if (!userId) return jsonResponse({ error: "Sign-in is required." }, 401);

    const limit = rateLimiter.consume(userId);
    if (!limit.allowed) {
      return jsonResponse(
        { error: "WorkSphere is temporarily unavailable." },
        429,
        { "Retry-After": String(limit.retryAfterSeconds) },
      );
    }

    let parsed: unknown;
    try {
      const result = await readLimitedJson(request);
      if (result.kind === "too-large") {
        return jsonResponse({ error: "The question is too large." }, 413);
      }
      if (result.kind === "invalid") {
        return jsonResponse({ error: "The question could not be read." }, 400);
      }
      parsed = result.value;
    } catch {
      return jsonResponse({ error: "The question could not be read." }, 400);
    }

    const input = validateWorkSphereRequest(parsed);
    if (!input) return jsonResponse({ error: "Enter a valid WorkSphere question." }, 400);

    let ledger: LedgerSummaryInput;
    try {
      ledger = await dependencies.loadLedger(userId);
    } catch {
      return jsonResponse({ error: "WorkSphere is unavailable." }, 503);
    }

    const answer = await answerWithWorkSphereAi(
      input.question,
      ledger,
      input.period,
      input.selectedDate,
      dependencies.generate,
    );
    return jsonResponse(answer, 200);
  };
}

function validateWorkSphereRequest(value: unknown): WorkSphereRequest | null {
  if (!isRecord(value)) return null;
  const allowedKeys = new Set(["question", "period", "selectedDate"]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return null;
  if (
    typeof value.question !== "string" ||
    !value.question.trim() ||
    value.question.trim().length > MAX_WORKSPHERE_QUESTION_LENGTH ||
    (value.period !== "day" && value.period !== "month" && value.period !== "year") ||
    !isDateKey(value.selectedDate)
  ) {
    return null;
  }
  return {
    question: value.question.trim(),
    period: value.period,
    selectedDate: value.selectedDate,
  };
}

async function readLimitedJson(
  request: Request,
): Promise<{ kind: "value"; value: unknown } | { kind: "too-large" } | { kind: "invalid" }> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_WORKSPHERE_REQUEST_BYTES) {
    return { kind: "too-large" };
  }

  const reader = request.body?.getReader();
  if (!reader) return { kind: "invalid" };

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_WORKSPHERE_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { kind: "too-large" };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return { kind: "value", value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { kind: "invalid" };
  }
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}
