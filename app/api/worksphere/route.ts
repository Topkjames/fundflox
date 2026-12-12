import { createEmptyLedgerV2 } from "../../../lib/pilot/ledgerV2";
import { classifyStoredLedger } from "../../../lib/pilot/storage";
import {
  createWorkSpherePostHandler,
  WorkSphereUserRateLimiter,
} from "../../../lib/pilot/worksphereApi";
import { WorkSphereGeminiGenerator } from "../../../lib/pilot/worksphereAi";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

const rateLimiter = new WorkSphereUserRateLimiter();
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const generate = apiKey ? createGeminiGenerator(apiKey, model) : null;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null = null;

  const handler = createWorkSpherePostHandler(
    {
      async authenticate() {
        supabase = await createSupabaseServerClient();
        const { data, error } = await supabase.auth.getUser();
        if (error) return null;
        return data.user?.id ?? null;
      },
      async loadLedger(userId) {
        if (!supabase) supabase = await createSupabaseServerClient();
        const { data, error } = await supabase
          .from("ledgers")
          .select("data")
          .eq("user_id", userId)
          .maybeSingle();
        if (error) throw new Error("The account ledger could not be loaded.");
        if (!data) return createEmptyLedgerV2();

        const classified = classifyStoredLedger(JSON.stringify(data.data));
        if (classified.kind !== "saved") {
          throw new Error("The account ledger could not be validated.");
        }
        return classified.ledger;
      },
      generate,
    },
    rateLimiter,
  );
  return handler(request);
}

function createGeminiGenerator(apiKey: string, model: string): WorkSphereGeminiGenerator {
  return async (input, signal) => {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: [
                "You are WorkSphere, a friendly assistant for small shop owners.",
                "Answer only from the supplied question, selected date/period, and aggregate figures.",
                "Never calculate, add, subtract, average, estimate, or invent numbers.",
                "Use only monetary amounts exactly as written in the aggregates and include the ₦ sign.",
                "If the supplied figures do not answer the question, say that the data does not show it.",
                "Never call the difference between sales and expenses profit.",
                "Keep the answer short, friendly, and in plain English. Use naira amounts.",
                "Do not repeat numeric dates; describe dates by weekday or selected period.",
              ].join(" "),
            }],
          },
          contents: [{
            role: "user",
            parts: [{ text: JSON.stringify(input) }],
          }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 180,
          },
        }),
        signal,
      },
    );
    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      console.error(`Gemini API error (${response.status}):`, errorBody);
      throw new Error("Gemini did not return an answer.");
    }

    const payload: unknown = await response.json();
    const text = extractGeminiText(payload);
    if (!text) throw new Error("Gemini returned an empty answer.");
    return text;
  };
}

function extractGeminiText(value: unknown): string | null {
  if (!isRecord(value) || !Array.isArray(value.candidates)) return null;
  const candidate = value.candidates[0];
  if (!isRecord(candidate) || !isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) {
    return null;
  }
  const text = candidate.content.parts
    .filter(isRecord)
    .map((part) => part.text)
    .filter((part): part is string => typeof part === "string")
    .join("")
    .trim();
  return text || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}