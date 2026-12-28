import { NextRequest, NextResponse } from "next/server";
import {
  EmptyDraftCompletionError,
  IdempotencyPayloadMismatchError,
  InvalidTransactionStateError,
  SalesInputValidationError,
  StaleVersionError,
  TransactionNotFoundError,
  UnauthorizedActorError,
} from "../../../lib/sales/errors";
import {
  SupabaseCatalogueProvider,
  SupabaseDiscountRuleProvider,
} from "../../../lib/sales/persistence/supabaseProviders";
import { SupabaseSalesRepository } from "../../../lib/sales/persistence/supabaseSalesRepository";
import { SalesService, type SaleLineIntent } from "../../../lib/sales/service";
import { resolveServerBusinessContext } from "../../../lib/server/businessContext";

function contextErrorResponse(kind: "unconfigured" | "unauthenticated" | "schema_not_ready", message?: string) {
  if (kind === "unauthenticated") {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (kind === "unconfigured") {
    return NextResponse.json({ error: "Cloud persistence is not configured.", localMode: true }, { status: 503 });
  }
  return NextResponse.json(
    { error: message ?? "Multi-tenant schema is not ready.", schemaNotReady: true },
    { status: 503 },
  );
}

function mapSalesError(err: unknown) {
  if (err instanceof UnauthorizedActorError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
  if (err instanceof TransactionNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (
    err instanceof StaleVersionError ||
    err instanceof IdempotencyPayloadMismatchError ||
    err instanceof InvalidTransactionStateError
  ) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  if (err instanceof SalesInputValidationError || err instanceof EmptyDraftCompletionError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  const message = err instanceof Error ? err.message : "Unexpected sales error.";
  return NextResponse.json({ error: message }, { status: 500 });
}

function buildSalesService(ctx: Extract<Awaited<ReturnType<typeof resolveServerBusinessContext>>, { kind: "ok" }>) {
  const { supabase } = ctx.session;
  return new SalesService({
    repository: new SupabaseSalesRepository(supabase),
    catalogueProvider: new SupabaseCatalogueProvider(supabase),
    discountRuleProvider: new SupabaseDiscountRuleProvider(supabase),
  });
}

export async function GET() {
  const ctx = await resolveServerBusinessContext();
  if (ctx.kind !== "ok") {
    return contextErrorResponse(ctx.kind, ctx.kind === "schema_not_ready" ? ctx.message : undefined);
  }

  try {
    const service = buildSalesService(ctx);
    const sales = await service.listSales(ctx.session.requestContext, { limit: 50 });
    return NextResponse.json({
      businessId: ctx.session.businessId,
      businessName: ctx.session.businessName,
      role: ctx.session.role,
      sales,
    });
  } catch (err) {
    return mapSalesError(err);
  }
}

export async function POST(request: NextRequest) {
  const ctx = await resolveServerBusinessContext();
  if (ctx.kind !== "ok") {
    return contextErrorResponse(ctx.kind, ctx.kind === "schema_not_ready" ? ctx.message : undefined);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const service = buildSalesService(ctx);
  const reqCtx = ctx.session.requestContext;
  const action = body.action;

  try {
    if (action === "createDraft") {
      const transaction = await service.createDraft(reqCtx, {
        notes: typeof body.notes === "string" ? body.notes : undefined,
        initialLines: Array.isArray(body.initialLines)
          ? (body.initialLines as SaleLineIntent[])
          : undefined,
        idempotencyKey:
          typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      });
      return NextResponse.json({ transaction }, { status: 201 });
    }

    if (action === "addLine") {
      const transaction = await service.addLineToDraft(reqCtx, {
        transactionId: String(body.transactionId ?? ""),
        expectedVersion: Number(body.expectedVersion),
        line: body.line as SaleLineIntent,
      });
      return NextResponse.json({ transaction });
    }

    if (action === "removeLine") {
      const transaction = await service.removeLineFromDraft(reqCtx, {
        transactionId: String(body.transactionId ?? ""),
        expectedVersion: Number(body.expectedVersion),
        lineId: String(body.lineId ?? ""),
      });
      return NextResponse.json({ transaction });
    }

    if (action === "updateNotes") {
      const transaction = await service.updateDraftNotes(reqCtx, {
        transactionId: String(body.transactionId ?? ""),
        expectedVersion: Number(body.expectedVersion),
        notes: typeof body.notes === "string" ? body.notes : undefined,
      });
      return NextResponse.json({ transaction });
    }

    if (action === "complete") {
      const transaction = await service.completeSale(reqCtx, {
        transactionId: String(body.transactionId ?? ""),
        expectedVersion: Number(body.expectedVersion),
        idempotencyKey:
          typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      });
      return NextResponse.json({ transaction });
    }

    if (action === "cancel") {
      const transaction = await service.cancelSale(reqCtx, {
        transactionId: String(body.transactionId ?? ""),
        expectedVersion: Number(body.expectedVersion),
        cancellationReason: String(body.cancellationReason ?? body.reason ?? ""),
        idempotencyKey:
          typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      });
      return NextResponse.json({ transaction });
    }

    return NextResponse.json({ error: "Unsupported sales action." }, { status: 400 });
  } catch (err) {
    return mapSalesError(err);
  }
}
