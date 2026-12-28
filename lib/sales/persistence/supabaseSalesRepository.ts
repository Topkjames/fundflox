import type { SupabaseClient } from "@supabase/supabase-js";
import type { CatalogItemType, SaleLineSnapshot } from "../../catalogue/catalog";
import type { DiscountRuleScope, DiscountScopeType } from "../../finance/discountRules";
import type { QuantityUnits } from "../../finance/sales";
import {
  IdempotencyPayloadMismatchError,
  InvalidTransactionStateError,
  SalesInputValidationError,
  StaleVersionError,
  TransactionNotFoundError,
} from "../errors";
import type {
  CancelSaleRepositoryParams,
  CompleteSaleRepositoryParams,
  CreateDraftSaleRepositoryParams,
  IdempotencyLookupParams,
  ListSalesRepositoryParams,
  PersistedIdempotencyRecord,
  PersistedSaleTransaction,
  SalesRepository,
  UpdateDraftSaleRepositoryParams,
} from "../repository";
import type {
  SaleLine,
  SaleLineDiscountSnapshot,
  SaleTransaction,
  SaleTransactionStatus,
} from "../transactions";
import { validateSaleTransaction } from "../transactions";

interface SaleRow {
  business_id: string;
  id: string;
  sale_number: string;
  status: SaleTransactionStatus;
  subtotal_kobo: number | string;
  discount_total_kobo: number | string;
  total_kobo: number | string;
  created_by_user_id: string;
  created_at: string;
  completed_by_user_id: string | null;
  completed_at: string | null;
  cancelled_by_user_id: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  notes: string | null;
  version: number | string;
  updated_at: string;
}

interface SaleLineRow {
  business_id: string;
  sale_transaction_id: string;
  id: string;
  line_order: number;
  catalog_item_id: string;
  catalog_item_name: string;
  item_type: CatalogItemType;
  variant_id: string | null;
  variant_name: string | null;
  category_id: string | null;
  category_name: string | null;
  unit_price_kobo: number | string;
  quantity_units: number | string;
  allow_fractional_quantity: boolean;
  subtotal_kobo: number | string;
  discount_kobo: number | string;
  line_total_kobo: number | string;
}

interface SaleLineDiscountRow {
  business_id: string;
  sale_transaction_id: string;
  sale_line_id: string;
  discount_source: "rule" | "manual";
  rule_id: string | null;
  rule_name: string | null;
  rule_scope: DiscountScopeType | null;
  is_quantity_override: boolean | null;
  discount_type: "percentage" | "fixed";
  configured_or_entered_value: number | string;
  discount_kobo: number | string;
  reason: string | null;
  applied_by_user_id: string;
  applied_at: string;
}

function toSafeInt(value: number | string, field: string): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(num)) {
    throw new SalesInputValidationError(field, `Field ${field} is not a safe integer.`);
  }
  return num;
}

function toIsoUtc(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toISOString();
}

function mapDiscountRow(row: SaleLineDiscountRow): SaleLineDiscountSnapshot {
  const discountKobo = toSafeInt(row.discount_kobo, "discount_kobo");
  const value = toSafeInt(row.configured_or_entered_value, "configured_or_entered_value");
  const appliedAt = toIsoUtc(row.applied_at);

  if (row.discount_source === "rule") {
    const scope: DiscountRuleScope =
      row.rule_scope === "variant"
        ? { type: "variant", variantId: row.rule_id ?? "" }
        : row.rule_scope === "catalogItem"
          ? { type: "catalogItem", catalogItemId: row.rule_id ?? "" }
          : row.rule_scope === "category"
            ? { type: "category", categoryId: row.rule_id ?? "" }
            : { type: "business" };

    return {
      source: "rule",
      ruleId: row.rule_id ?? "",
      ruleName: row.rule_name ?? "",
      scope,
      discountType: row.discount_type,
      configuredValue: value,
      discountKobo,
      appliedByUserId: row.applied_by_user_id,
      appliedAt,
      isQuantityOverride: Boolean(row.is_quantity_override),
    };
  }

  return {
    source: "manual",
    discountType: row.discount_type,
    enteredValue: value,
    discountKobo,
    reason: row.reason ?? "",
    appliedByUserId: row.applied_by_user_id,
    appliedAt,
  };
}

function mapSaleAggregate(
  header: SaleRow,
  lineRows: readonly SaleLineRow[],
  discountRows: readonly SaleLineDiscountRow[],
): PersistedSaleTransaction {
  const discountByLineId = new Map<string, SaleLineDiscountSnapshot>();
  for (const dRow of discountRows) {
    discountByLineId.set(dRow.sale_line_id, mapDiscountRow(dRow));
  }

  const lines: SaleLine[] = [...lineRows]
    .sort((a, b) => a.line_order - b.line_order)
    .map((line) => {
      const itemSnapshot: SaleLineSnapshot = {
        businessId: line.business_id,
        catalogItemId: line.catalog_item_id,
        catalogItemName: line.catalog_item_name,
        itemType: line.item_type,
        ...(line.variant_id !== null ? { variantId: line.variant_id } : {}),
        ...(line.variant_name !== null ? { variantName: line.variant_name } : {}),
        ...(line.category_id !== null ? { categoryId: line.category_id } : {}),
        ...(line.category_name !== null ? { categoryName: line.category_name } : {}),
        unitPriceKobo: toSafeInt(line.unit_price_kobo, "unit_price_kobo"),
        quantityUnits: toSafeInt(line.quantity_units, "quantity_units") as QuantityUnits,
        allowFractionalQuantity: line.allow_fractional_quantity,
        subtotalKobo: toSafeInt(line.subtotal_kobo, "subtotal_kobo"),
      };
      const discountApplied = discountByLineId.get(line.id);

      return {
        id: line.id,
        itemSnapshot,
        subtotalKobo: toSafeInt(line.subtotal_kobo, "subtotal_kobo"),
        ...(discountApplied ? { discountApplied } : {}),
        discountKobo: toSafeInt(line.discount_kobo, "discount_kobo"),
        lineTotalKobo: toSafeInt(line.line_total_kobo, "line_total_kobo"),
      };
    });

  return {
    id: header.id,
    businessId: header.business_id,
    saleNumber: header.sale_number,
    status: header.status,
    lines,
    subtotalKobo: toSafeInt(header.subtotal_kobo, "subtotal_kobo"),
    discountTotalKobo: toSafeInt(header.discount_total_kobo, "discount_total_kobo"),
    totalKobo: toSafeInt(header.total_kobo, "total_kobo"),
    createdByUserId: header.created_by_user_id,
    createdAt: toIsoUtc(header.created_at),
    ...(header.completed_by_user_id !== null ? { completedByUserId: header.completed_by_user_id } : {}),
    ...(header.completed_at !== null ? { completedAt: toIsoUtc(header.completed_at) } : {}),
    ...(header.cancelled_by_user_id !== null ? { cancelledByUserId: header.cancelled_by_user_id } : {}),
    ...(header.cancelled_at !== null ? { cancelledAt: toIsoUtc(header.cancelled_at) } : {}),
    ...(header.cancellation_reason !== null ? { cancellationReason: header.cancellation_reason } : {}),
    ...(header.notes !== null ? { notes: header.notes } : {}),
    version: toSafeInt(header.version, "version"),
    updatedAt: toIsoUtc(header.updated_at),
  };
}

function summarizeLines(lines: readonly SaleLine[]) {
  let subtotalKobo = 0;
  let discountTotalKobo = 0;
  for (const line of lines) {
    subtotalKobo += line.subtotalKobo;
    discountTotalKobo += line.discountKobo;
  }
  return {
    subtotalKobo,
    discountTotalKobo,
    totalKobo: subtotalKobo - discountTotalKobo,
  };
}

export class SupabaseSalesRepository implements SalesRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async getById(businessId: string, transactionId: string): Promise<PersistedSaleTransaction | null> {
    const { data: header, error: headerErr } = await this.supabase
      .from("sales_transactions")
      .select("*")
      .eq("business_id", businessId)
      .eq("id", transactionId)
      .maybeSingle();
    if (headerErr) throw new Error(headerErr.message);
    if (!header) return null;

    const [{ data: lines, error: linesErr }, { data: discounts, error: discErr }] = await Promise.all([
      this.supabase
        .from("sale_lines")
        .select("*")
        .eq("business_id", businessId)
        .eq("sale_transaction_id", transactionId)
        .order("line_order", { ascending: true }),
      this.supabase
        .from("sale_line_discounts")
        .select("*")
        .eq("business_id", businessId)
        .eq("sale_transaction_id", transactionId),
    ]);
    if (linesErr) throw new Error(linesErr.message);
    if (discErr) throw new Error(discErr.message);

    return mapSaleAggregate(
      header as SaleRow,
      (lines ?? []) as SaleLineRow[],
      (discounts ?? []) as SaleLineDiscountRow[],
    );
  }

  async getIdempotencyRecord(
    params: IdempotencyLookupParams,
  ): Promise<PersistedIdempotencyRecord | null> {
    const { data, error } = await this.supabase
      .from("idempotency_records")
      .select("payload_hash, sale_transaction_id")
      .eq("business_id", params.businessId)
      .eq("operation", params.operation)
      .eq("idempotency_key", params.key)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;

    const tx = await this.getById(params.businessId, data.sale_transaction_id);
    if (!tx) return null;
    return {
      payloadHash: data.payload_hash,
      transaction: tx,
    };
  }

  async createDraft(params: CreateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    const { draft, idempotencyKey, payloadHash } = params;
    const lines = draft.initialLines ?? [];
    const { subtotalKobo, discountTotalKobo, totalKobo } = summarizeLines(lines);

    const candidate: SaleTransaction = {
      id: draft.id,
      businessId: draft.businessId,
      saleNumber: "SO-000000",
      status: "draft",
      lines,
      subtotalKobo,
      discountTotalKobo,
      totalKobo,
      createdByUserId: draft.createdByUserId,
      createdAt: draft.createdAt,
      ...(draft.notes !== undefined ? { notes: draft.notes } : {}),
    };
    validateSaleTransaction(candidate);

    const { data, error } = await this.supabase.rpc("sales_create_draft", {
      p_business_id: draft.businessId,
      p_id: draft.id,
      p_created_by_user_id: draft.createdByUserId,
      p_created_at: draft.createdAt,
      p_subtotal_kobo: subtotalKobo,
      p_discount_total_kobo: discountTotalKobo,
      p_total_kobo: totalKobo,
      p_notes: draft.notes ?? null,
      p_lines: lines,
      p_idempotency_key: idempotencyKey ?? null,
      p_payload_hash: payloadHash ?? null,
    });
    if (error) throw new Error(error.message);

    const row = Array.isArray(data) ? data[0] : data;
    if (row?.idempotency_conflict) {
      throw new IdempotencyPayloadMismatchError(idempotencyKey ?? "");
    }
    const txId: string = row?.replayed_tx_id ?? draft.id;
    const persisted = await this.getById(draft.businessId, txId);
    if (!persisted) throw new TransactionNotFoundError(txId, draft.businessId);
    return persisted;
  }

  async updateDraft(params: UpdateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    const { transaction, expectedVersion } = params;
    validateSaleTransaction(transaction);

    const { error } = await this.supabase.rpc("sales_update_draft", {
      p_business_id: transaction.businessId,
      p_id: transaction.id,
      p_expected_version: expectedVersion,
      p_subtotal_kobo: transaction.subtotalKobo,
      p_discount_total_kobo: transaction.discountTotalKobo,
      p_total_kobo: transaction.totalKobo,
      p_notes: transaction.notes ?? null,
      p_lines: transaction.lines,
    });
    if (error) {
      if (error.message.includes("STALE_OR_INVALID_STATE")) {
        const existing = await this.getById(transaction.businessId, transaction.id);
        if (!existing) throw new TransactionNotFoundError(transaction.id, transaction.businessId);
        if (existing.status !== "draft") {
          throw new InvalidTransactionStateError(
            transaction.id,
            `Cannot update draft when status is '${existing.status}'.`,
          );
        }
        throw new StaleVersionError(transaction.id, expectedVersion, existing.version);
      }
      throw new Error(error.message);
    }

    const updated = await this.getById(transaction.businessId, transaction.id);
    if (!updated) throw new TransactionNotFoundError(transaction.id, transaction.businessId);
    return updated;
  }

  async complete(params: CompleteSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    const { transaction, expectedVersion, idempotencyKey, payloadHash } = params;
    validateSaleTransaction(transaction);

    const { data, error } = await this.supabase.rpc("sales_complete", {
      p_business_id: transaction.businessId,
      p_id: transaction.id,
      p_expected_version: expectedVersion,
      p_completed_by_user_id: transaction.completedByUserId,
      p_completed_at: transaction.completedAt,
      p_subtotal_kobo: transaction.subtotalKobo,
      p_discount_total_kobo: transaction.discountTotalKobo,
      p_total_kobo: transaction.totalKobo,
      p_notes: transaction.notes ?? null,
      p_lines: transaction.lines,
      p_idempotency_key: idempotencyKey ?? null,
      p_payload_hash: payloadHash ?? null,
    });
    if (error) {
      if (error.message.includes("NOT_FOUND")) {
        throw new TransactionNotFoundError(transaction.id, transaction.businessId);
      }
      if (error.message.includes("INVALID_STATE") || error.message.includes("STALE_VERSION")) {
        const existing = await this.getById(transaction.businessId, transaction.id);
        if (!existing) throw new TransactionNotFoundError(transaction.id, transaction.businessId);
        if (existing.status !== "draft") {
          throw new InvalidTransactionStateError(
            transaction.id,
            `Cannot complete sale when status is '${existing.status}'.`,
          );
        }
        throw new StaleVersionError(transaction.id, expectedVersion, existing.version);
      }
      throw new Error(error.message);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row?.idempotency_conflict) {
      throw new IdempotencyPayloadMismatchError(idempotencyKey ?? "");
    }
    const txId: string = row?.replayed_tx_id ?? transaction.id;
    const updated = await this.getById(transaction.businessId, txId);
    if (!updated) throw new TransactionNotFoundError(txId, transaction.businessId);
    return updated;
  }

  async cancel(params: CancelSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    const { transaction, expectedVersion, idempotencyKey, payloadHash } = params;
    validateSaleTransaction(transaction);

    const { data, error } = await this.supabase.rpc("sales_cancel", {
      p_business_id: transaction.businessId,
      p_id: transaction.id,
      p_expected_version: expectedVersion,
      p_cancelled_by_user_id: transaction.cancelledByUserId,
      p_cancelled_at: transaction.cancelledAt,
      p_cancellation_reason: transaction.cancellationReason,
      p_idempotency_key: idempotencyKey ?? null,
      p_payload_hash: payloadHash ?? null,
    });
    if (error) {
      if (error.message.includes("STALE_OR_INVALID_STATE")) {
        const existing = await this.getById(transaction.businessId, transaction.id);
        if (!existing) throw new TransactionNotFoundError(transaction.id, transaction.businessId);
        if (existing.status !== "completed") {
          throw new InvalidTransactionStateError(
            transaction.id,
            `Cannot cancel sale when status is '${existing.status}'.`,
          );
        }
        throw new StaleVersionError(transaction.id, expectedVersion, existing.version);
      }
      throw new Error(error.message);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row?.idempotency_conflict) {
      throw new IdempotencyPayloadMismatchError(idempotencyKey ?? "");
    }
    const txId: string = row?.replayed_tx_id ?? transaction.id;
    const updated = await this.getById(transaction.businessId, txId);
    if (!updated) throw new TransactionNotFoundError(txId, transaction.businessId);
    return updated;
  }

  async list(params: ListSalesRepositoryParams): Promise<PersistedSaleTransaction[]> {
    let query = this.supabase
      .from("sales_transactions")
      .select("*")
      .eq("business_id", params.businessId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (params.status) query = query.eq("status", params.status);
    if (params.fromDate) query = query.gte("created_at", params.fromDate);
    if (params.toDate) query = query.lte("created_at", params.toDate);
    const limit = params.limit ?? 50;
    const offset = params.offset ?? 0;
    query = query.range(offset, offset + limit - 1);

    const { data: headers, error: headerErr } = await query;
    if (headerErr) throw new Error(headerErr.message);
    if (!headers || headers.length === 0) return [];

    const txIds = headers.map((h) => h.id as string);
    const [{ data: lines, error: linesErr }, { data: discounts, error: discErr }] = await Promise.all([
      this.supabase
        .from("sale_lines")
        .select("*")
        .eq("business_id", params.businessId)
        .in("sale_transaction_id", txIds),
      this.supabase
        .from("sale_line_discounts")
        .select("*")
        .eq("business_id", params.businessId)
        .in("sale_transaction_id", txIds),
    ]);
    if (linesErr) throw new Error(linesErr.message);
    if (discErr) throw new Error(discErr.message);

    const linesByTx = new Map<string, SaleLineRow[]>();
    for (const row of (lines ?? []) as SaleLineRow[]) {
      const arr = linesByTx.get(row.sale_transaction_id) ?? [];
      arr.push(row);
      linesByTx.set(row.sale_transaction_id, arr);
    }

    const discountsByTx = new Map<string, SaleLineDiscountRow[]>();
    for (const row of (discounts ?? []) as SaleLineDiscountRow[]) {
      const arr = discountsByTx.get(row.sale_transaction_id) ?? [];
      arr.push(row);
      discountsByTx.set(row.sale_transaction_id, arr);
    }

    return (headers as SaleRow[]).map((header) =>
      mapSaleAggregate(
        header,
        linesByTx.get(header.id) ?? [],
        discountsByTx.get(header.id) ?? [],
      ),
    );
  }
}
