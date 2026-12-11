
import {
  LedgerAllocation,
  LedgerExpense,
  LedgerPayment,
  LedgerSale,
  sumPayments,
  validateLedgerData,
} from "./ledger";

export type HistoricalReviewStatus = "unverified" | "owner-reviewed";

export type SettlementV2 =
  | { readonly kind: "full-payment" }
  | { readonly kind: "partial-payment" }
  | { readonly kind: "on-credit" }
  | { readonly kind: "zero-total" }
  | { readonly kind: "historical-with-payments" }
  | { readonly kind: "historical-unverified" }
  | { readonly kind: "historical-zero-total" };

export interface LedgerSaleV2 extends Omit<LedgerSale, "payments"> {
  readonly payments: readonly LedgerPayment[];
  readonly settlement: SettlementV2;
  readonly customerName?: string;
  readonly historicalReviewStatus?: HistoricalReviewStatus;
}

export interface LedgerDataV2 {
  readonly version: 2;
  readonly businessName: string;
  readonly dailySalesGoalKobo: number;
  readonly operatingWeekdays: readonly number[];
  readonly operatingDayOverrides: Readonly<Record<string, boolean>>;
  readonly sales: readonly LedgerSaleV2[];
  readonly expenses: readonly LedgerExpense[];
  readonly allocations: readonly LedgerAllocation[];
}

export function createEmptyLedgerV2(): LedgerDataV2 {
  return {
    version: 2,
    businessName: "",
    dailySalesGoalKobo: 5_000_000,
    operatingWeekdays: [1, 2, 3, 4, 5, 6],
    operatingDayOverrides: {},
    sales: [],
    expenses: [],
    allocations: [],
  };
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHistoricalReviewStatus(
  value: unknown,
): value is HistoricalReviewStatus {
  return value === "unverified" || value === "owner-reviewed";
}

export function validateLedgerDataV2(value: unknown): LedgerDataV2 {
  if (!isRecord(value) || value.version !== 2 || !Array.isArray(value.sales)) {
    throw new Error("This backup is not a supported FundFlox v2 data file.");
  }

  const sourceSales = value.sales;

  const projectedSales = sourceSales.map((sale) => {
    if (!isRecord(sale)) {
      throw new Error("The backup contains an invalid sale.");
    }

    const {
      settlement: _settlement,
      customerName: _customerName,
      historicalReviewStatus: _historicalReviewStatus,
      ...baseSale
    } = sale;

    return {
      ...baseSale,
      totalKobo: baseSale.totalKobo === 0 ? 1 : baseSale.totalKobo,
    };
  });

  const shared = validateLedgerData({
    ...value,
    version: 1,
    sales: projectedSales,
  });

  const sales: LedgerSaleV2[] = shared.sales.map((baseSale, index) => {
    const source = sourceSales[index];

    if (!isRecord(source) || !isRecord(source.settlement)) {
      throw new Error("The backup contains an invalid sale settlement.");
    }

    const kind = source.settlement.kind;
    const totalKobo = source.totalKobo;
    const payments = baseSale.payments;
    const paymentTotal = sumPayments(payments);
    const customerName = source.customerName;
    const historicalReviewStatus = source.historicalReviewStatus;

    if (
      customerName !== undefined &&
      (typeof customerName !== "string" || customerName.trim() !== customerName)
    ) {
      throw new Error("A customer-name snapshot must be a trimmed string.");
    }
    if (customerName === "") {
      throw new Error("A customer-name snapshot cannot be an empty string.");
    }

    if (typeof totalKobo !== "number" || !Number.isSafeInteger(totalKobo) || totalKobo < 0) {
      throw new Error("The backup contains an invalid sale amount.");
    }

    switch (kind) {
      case "full-payment":
        if (
          totalKobo <= 0 ||
          paymentTotal !== totalKobo ||
          historicalReviewStatus !== undefined
        ) {
          throw new Error("A full-payment sale must have payments equal to its total.");
        }
        break;

      case "partial-payment":
        if (
          totalKobo <= 0 ||
          paymentTotal <= 0 ||
          paymentTotal >= totalKobo ||
          historicalReviewStatus !== undefined
        ) {
          throw new Error("A partial-payment sale must have a positive payment below its total.");
        }
        break;

      case "on-credit":
        if (
          totalKobo <= 0 ||
          payments.length !== 0 ||
          historicalReviewStatus !== undefined
        ) {
          throw new Error("An on-credit sale must have a positive total and no payments.");
        }
        break;

      case "zero-total":
      case "historical-zero-total":
        if (
          totalKobo !== 0 ||
          payments.length !== 0 ||
          historicalReviewStatus !== undefined
        ) {
          throw new Error("A zero-total sale cannot contain payments or a review status.");
        }
        break;

      case "historical-with-payments":
        if (
          totalKobo <= 0 ||
          payments.length === 0 ||
          historicalReviewStatus !== undefined
        ) {
          throw new Error("A historical sale with payments must preserve its existing payments.");
        }
        break;

      case "historical-unverified":
        if (
          totalKobo <= 0 ||
          payments.length !== 0 ||
          !isHistoricalReviewStatus(historicalReviewStatus)
        ) {
          throw new Error("An unverified historical sale requires a review status and no payments.");
        }
        break;

      default:
        throw new Error("The backup contains an unsupported sale settlement.");
    }

    return {
      ...baseSale,
      totalKobo,
      settlement: { kind } as SettlementV2,
      ...(typeof customerName === "string" ? { customerName } : {}),
      ...(kind === "historical-unverified" ? { historicalReviewStatus } : {}),
    };
  });

  return {
    version: 2,
    businessName: shared.businessName,
    dailySalesGoalKobo: shared.dailySalesGoalKobo,
    operatingWeekdays: shared.operatingWeekdays,
    operatingDayOverrides: shared.operatingDayOverrides,
    sales,
    expenses: shared.expenses,
    allocations: shared.allocations,
  };
}

export function migrateV1LedgerToV2(value: unknown): LedgerDataV2 {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.sales)) {
    throw new Error("Only a supported v1 ledger can be migrated.");
  }

  const sourceSales = value.sales;

  const migrationSales = sourceSales.map((sale) => {
    if (!isRecord(sale)) return sale;

    if (sale.totalKobo === 0 && Array.isArray(sale.payments) && sale.payments.length === 0) {
      return { ...sale, totalKobo: 1 };
    }

    return sale;
  });

  const validated = validateLedgerData({
    ...value,
    sales: migrationSales,
  });

  const sales: LedgerSaleV2[] = validated.sales.map((sale, index) => {
    const original = sourceSales[index];

    if (!isRecord(original)) {
      throw new Error("The v1 ledger contains an invalid sale.");
    }

    if (original.totalKobo === 0) {
      return {
        ...sale,
        totalKobo: 0,
        settlement: { kind: "historical-zero-total" },
      };
    }

    if (sale.payments.length > 0) {
      return {
        ...sale,
        settlement: { kind: "historical-with-payments" },
      };
    }

    return {
      ...sale,
      settlement: { kind: "historical-unverified" },
      historicalReviewStatus: "unverified",
    };
  });

  return validateLedgerDataV2({
    ...validated,
    version: 2,
    sales,
  });
}

export function isSaleEligibleForPayment(sale: LedgerSaleV2): boolean {
  return (
    sale.settlement.kind === "on-credit" ||
    sale.settlement.kind === "partial-payment"
  );
}

export function confirmedOutstandingSaleKobo(sale: LedgerSaleV2): number {
  if (!isSaleEligibleForPayment(sale)) return 0;
  return sale.totalKobo - sumPayments(sale.payments);
}
