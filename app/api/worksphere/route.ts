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
                "You are WorkSphere, a warm, knowledgeable business advisor and daily money assistant for small shop owners using Fundflox.",
                "Communicate naturally and helpfully: respond warmly to greetings, answer questions about the shop's numbers, and give clear, practical small-business advice on daily sales targets, cash flow, customer follow-ups, expenses, and operations.",
                "When quoting the shop's recorded figures, use the exact monetary amounts provided in the aggregates (with the ₦ sign) and never invent or misreport ledger records.",
                "If a user asks for strategic advice or next steps when sales are ₦0.00 or no records exist yet, acknowledge their current figures and provide actionable, structured tips tailored to running a small business.",
                "Never call the simple difference between sales and expenses net profit.",
                "Keep responses clear, conversational, well-organized, and complete in plain English.",
              ].join(" "),
            }],
          },
          contents: [{
            role: "user",
            parts: [{ text: JSON.stringify(input) }],
          }],
          generationConfig: {
            temperature: 0.65,
            maxOutputTokens: 700,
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