"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { CatalogItem, CatalogVariant, Category } from "../../lib/catalogue/catalog";
import {
  evaluateDiscountRulesForLineItem,
  type DiscountRule,
} from "../../lib/finance/discountRules";
import { formatNaira, nairaToKobo } from "../../lib/finance/money";
import {
  calculateSubtotal,
  parseQuantity,
  QUANTITY_SCALE,
  type QuantityUnits,
} from "../../lib/finance/sales";
import { InMemorySalesRepository } from "../../lib/sales/adapters/inMemorySalesRepository";
import type { PersistedSaleTransaction } from "../../lib/sales/repository";
import {
  SalesService,
  type CatalogueProvider,
  type DiscountRuleProvider,
  type SalesRequestContext,
  type ServiceDiscountSelection,
} from "../../lib/sales/service";

interface SalesWorkspaceProps {
  localMode?: boolean;
  userId: string;
}

export default function SalesWorkspace({ localMode = false, userId }: SalesWorkspaceProps) {
  const [loading, setLoading] = useState(!localMode);
  const [schemaNotice, setSchemaNotice] = useState("");
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [businessName, setBusinessName] = useState("My Business");
  const [role, setRole] = useState("owner");

  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [variants, setVariants] = useState<CatalogVariant[]>([]);
  const [discountRules, setDiscountRules] = useState<DiscountRule[]>([]);
  const [sales, setSales] = useState<PersistedSaleTransaction[]>([]);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);

  // Local fallback engine when Supabase is unconfigured or schema not yet migrated
  const [usingLocalEngine, setUsingLocalEngine] = useState(localMode);
  const localEngine = useMemo(() => {
    const repo = new InMemorySalesRepository();
    const localItems = new Map<string, CatalogItem>();
    const localVariants = new Map<string, CatalogVariant[]>();
    const localRules: DiscountRule[] = [];

    const catalogueProvider: CatalogueProvider = {
      async getItemDetails(businessId, catalogItemId) {
        const item = localItems.get(catalogItemId);
        if (!item || item.businessId !== businessId) return null;
        return {
          item,
          variants: localVariants.get(catalogItemId) ?? [],
        };
      },
    };
    const discountRuleProvider: DiscountRuleProvider = {
      async getActiveRules() {
        return localRules.filter((r) => r.enabled);
      },
    };
    const service = new SalesService({
      repository: repo,
      catalogueProvider,
      discountRuleProvider,
    });
    const ctx: SalesRequestContext = {
      userId: userId || "local_owner",
      businessId: "biz_local",
      operationalPermissions: {
        canCreateDraft: true,
        canUpdateDraft: true,
        canCompleteSale: true,
        canCancelSale: true,
        canViewSales: true,
      },
      discountPermissions: {
        canApplyConfiguredDiscounts: true,
        canApplyNonMatchingRules: true,
        canApplyManualDiscounts: true,
        maxManualDiscountBasisPoints: 10000,
      },
    };
    return { service, ctx, localItems, localVariants, localRules };
  }, [userId]);

  // Forms
  const [itemName, setItemName] = useState("");
  const [itemType, setItemType] = useState<"product" | "service">("product");
  const [itemPriceNaira, setItemPriceNaira] = useState("");
  const [allowFractional, setAllowFractional] = useState(false);

  const [ruleName, setRuleName] = useState("");
  const [ruleType, setRuleType] = useState<"percentage" | "fixed">("percentage");
  const [ruleValue, setRuleValue] = useState("");
  const [ruleMinQty, setRuleMinQty] = useState("");

  const [lineItemId, setLineItemId] = useState("");
  const [lineVariantId, setLineVariantId] = useState("");
  const [lineQtyText, setLineQtyText] = useState("1");
  const [selectedRuleId, setSelectedRuleId] = useState<string>("");
  const [cancelReason, setCancelReason] = useState("");

  useEffect(() => {
    if (localMode) return;
    let cancelled = false;

    async function load() {
      try {
        const [catRes, salesRes] = await Promise.all([
          fetch("/api/catalogue"),
          fetch("/api/sales"),
        ]);
        if (cancelled) return;

        if (catRes.status === 503 || salesRes.status === 503) {
          const body = await catRes.json().catch(() => ({}));
          if (cancelled) return;
          setUsingLocalEngine(true);
          setSchemaNotice(
            body.error ||
              "Multi-tenant Supabase schema not yet applied. Running in local domain preview mode.",
          );
          setLoading(false);
          return;
        }

        if (!catRes.ok || !salesRes.ok) {
          const errBody = await catRes.json().catch(() => ({}));
          if (cancelled) return;
          setError(errBody.error || "Could not load sales workspace.");
          setLoading(false);
          return;
        }

        const catData = await catRes.json();
        const salesData = await salesRes.json();
        if (cancelled) return;

        setUsingLocalEngine(false);
        setSchemaNotice("");
        setBusinessName(catData.businessName || "My Business");
        setRole(catData.role || "owner");
        setCategories(catData.categories ?? []);
        setItems(catData.items ?? []);
        setVariants(catData.variants ?? []);
        setDiscountRules(catData.discountRules ?? []);
        setSales(salesData.sales ?? []);
        if (Array.isArray(salesData.sales) && salesData.sales.length > 0) {
          setSelectedSaleId((current) => current ?? salesData.sales[0].id);
        }
      } catch {
        if (!cancelled) setError("Network error while loading sales workspace.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [localMode]);

  const selectedSale = useMemo(
    () => sales.find((s) => s.id === selectedSaleId) ?? null,
    [sales, selectedSaleId],
  );

  const selectedItem = useMemo(
    () => items.find((i) => i.id === lineItemId) ?? null,
    [items, lineItemId],
  );

  const itemVariants = useMemo(
    () => variants.filter((v) => v.catalogItemId === lineItemId && v.status === "active"),
    [variants, lineItemId],
  );

  // Option C live discount evaluation for the currently composed line
  const evaluatedRules = useMemo(() => {
    if (!selectedItem) return [];
    const qtyNum = Number(lineQtyText);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return [];

    let qtyUnits: QuantityUnits;
    try {
      qtyUnits = parseQuantity(lineQtyText, selectedItem.allowFractionalQuantity);
    } catch {
      return [];
    }

    const activeVariant = selectedItem.hasVariants
      ? itemVariants.find((v) => v.id === lineVariantId)
      : undefined;
    const unitPriceKobo = selectedItem.hasVariants
      ? activeVariant?.unitPriceKobo
      : selectedItem.unitPriceKobo;
    if (unitPriceKobo === undefined) return [];

    const subtotalKobo = calculateSubtotal(unitPriceKobo, qtyUnits);
    return evaluateDiscountRulesForLineItem(discountRules, {
      catalogItemId: selectedItem.id,
      variantId: activeVariant?.id,
      categoryId: selectedItem.categoryId,
      quantityUnits: qtyUnits,
      subtotalKobo,
    });
  }, [selectedItem, itemVariants, lineVariantId, lineQtyText, discountRules]);

  async function handleCreateItem(e: FormEvent) {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    const priceNum = Number(itemPriceNaira);
    if (!itemName.trim() || !Number.isFinite(priceNum) || priceNum < 0) {
      setError("Enter an item name and a valid price in ₦.");
      return;
    }
    const unitPriceKobo = nairaToKobo(itemPriceNaira.trim());

    if (usingLocalEngine) {
      const id = `item_${Date.now()}`;
      const newItem: CatalogItem = {
        id,
        businessId: localEngine.ctx.businessId,
        name: itemName.trim(),
        type: itemType,
        hasVariants: false,
        allowFractionalQuantity: allowFractional,
        unitPriceKobo,
        status: "active",
      };
      localEngine.localItems.set(id, newItem);
      setItems((prev) => [...prev, newItem]);
      setLineItemId(id);
      setItemName("");
      setItemPriceNaira("");
      setStatusMessage(`Added "${newItem.name}" to catalogue.`);
      return;
    }

    const res = await fetch("/api/catalogue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "createItem",
        name: itemName.trim(),
        type: itemType,
        hasVariants: false,
        allowFractionalQuantity: allowFractional,
        unitPriceKobo,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not create item.");
      return;
    }
    setItems((prev) => [...prev, data.item]);
    setLineItemId(data.item.id);
    setItemName("");
    setItemPriceNaira("");
    setStatusMessage(`Added "${data.item.name}" to catalogue.`);
  }

  async function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    const rawVal = Number(ruleValue);
    if (!ruleName.trim() || !Number.isFinite(rawVal) || rawVal <= 0) {
      setError("Enter a discount rule name and positive value.");
      return;
    }
    const discountValue =
      ruleType === "percentage" ? Math.round(rawVal * 100) : nairaToKobo(ruleValue.trim());
    const minQtyUnits =
      ruleMinQty.trim() && Number(ruleMinQty) > 0
        ? Math.round(Number(ruleMinQty) * QUANTITY_SCALE)
        : undefined;

    if (usingLocalEngine) {
      const rule: DiscountRule = {
        id: `rule_${Date.now()}`,
        name: ruleName.trim(),
        enabled: true,
        discount:
          ruleType === "percentage"
            ? { type: "percentage", basisPoints: discountValue }
            : { type: "fixed", amountKobo: discountValue },
        scope: { type: "business" },
        ...(minQtyUnits ? { minQuantityUnits: minQtyUnits as QuantityUnits } : {}),
      };
      localEngine.localRules.push(rule);
      setDiscountRules((prev) => [...prev, rule]);
      setRuleName("");
      setRuleValue("");
      setRuleMinQty("");
      setStatusMessage(`Added discount rule "${rule.name}".`);
      return;
    }

    const res = await fetch("/api/catalogue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "createDiscountRule",
        name: ruleName.trim(),
        discountType: ruleType,
        discountValue,
        scopeType: "business",
        minQuantityUnits: minQtyUnits ?? null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not create discount rule.");
      return;
    }
    setDiscountRules((prev) => [...prev, data.discountRule]);
    setRuleName("");
    setRuleValue("");
    setRuleMinQty("");
    setStatusMessage(`Added discount rule "${data.discountRule.name}".`);
  }

  async function handleCreateDraft() {
    setError("");
    setStatusMessage("");
    if (usingLocalEngine) {
      try {
        const tx = await localEngine.service.createDraft(localEngine.ctx, {});
        setSales((prev) => [tx, ...prev]);
        setSelectedSaleId(tx.id);
        setStatusMessage(`Created draft ${tx.saleNumber}.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not create draft.");
      }
      return;
    }

    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "createDraft" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not create draft.");
      return;
    }
    setSales((prev) => [data.transaction, ...prev]);
    setSelectedSaleId(data.transaction.id);
    setStatusMessage(`Created draft ${data.transaction.saleNumber}.`);
  }

  async function handleAddLine(e: FormEvent) {
    e.preventDefault();
    if (!selectedSale || !selectedItem) return;
    setError("");
    setStatusMessage("");

    const qty = Number(lineQtyText);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Enter a valid positive quantity.");
      return;
    }

    const discountSelection: ServiceDiscountSelection | undefined = selectedRuleId
      ? { type: "rule", ruleId: selectedRuleId }
      : undefined;

    const lineIntent = {
      catalogItemId: selectedItem.id,
      ...(selectedItem.hasVariants && lineVariantId ? { variantId: lineVariantId } : {}),
      quantityInput: lineQtyText,
      ...(discountSelection ? { discountSelection } : {}),
    };

    if (usingLocalEngine) {
      try {
        const updated = await localEngine.service.addLineToDraft(localEngine.ctx, {
          transactionId: selectedSale.id,
          expectedVersion: selectedSale.version,
          line: lineIntent,
        });
        setSales((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setSelectedRuleId("");
        setStatusMessage(`Added "${selectedItem.name}" to ${updated.saleNumber}.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not add line.");
      }
      return;
    }

    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "addLine",
        transactionId: selectedSale.id,
        expectedVersion: selectedSale.version,
        line: lineIntent,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not add line.");
      return;
    }
    setSales((prev) => prev.map((s) => (s.id === data.transaction.id ? data.transaction : s)));
    setSelectedRuleId("");
    setStatusMessage(`Added "${selectedItem.name}" to ${data.transaction.saleNumber}.`);
  }

  async function handleCompleteSale() {
    if (!selectedSale) return;
    setError("");
    setStatusMessage("");
    if (usingLocalEngine) {
      try {
        const updated = await localEngine.service.completeSale(localEngine.ctx, {
          transactionId: selectedSale.id,
          expectedVersion: selectedSale.version,
        });
        setSales((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setStatusMessage(`Completed ${updated.saleNumber}. Snapshot and totals are now immutable.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not complete sale.");
      }
      return;
    }

    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "complete",
        transactionId: selectedSale.id,
        expectedVersion: selectedSale.version,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not complete sale.");
      return;
    }
    setSales((prev) => prev.map((s) => (s.id === data.transaction.id ? data.transaction : s)));
    setStatusMessage(`Completed ${data.transaction.saleNumber}. Snapshot and totals are now immutable.`);
  }

  async function handleCancelSale(e: FormEvent) {
    e.preventDefault();
    if (!selectedSale) return;
    setError("");
    setStatusMessage("");
    if (!cancelReason.trim()) {
      setError("Cancellation reason is required.");
      return;
    }

    if (usingLocalEngine) {
      try {
        const updated = await localEngine.service.cancelSale(localEngine.ctx, {
          transactionId: selectedSale.id,
          expectedVersion: selectedSale.version,
          cancellationReason: cancelReason.trim(),
        });
        setSales((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        setCancelReason("");
        setStatusMessage(`Cancelled ${updated.saleNumber}.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not cancel sale.");
      }
      return;
    }

    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "cancel",
        transactionId: selectedSale.id,
        expectedVersion: selectedSale.version,
        reason: cancelReason.trim(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not cancel sale.");
      return;
    }
    setSales((prev) => prev.map((s) => (s.id === data.transaction.id ? data.transaction : s)));
    setCancelReason("");
    setStatusMessage(`Cancelled ${data.transaction.saleNumber}.`);
  }

  if (loading) {
    return (
      <section className="panel">
        <p className="eyebrow">SALES & CATALOGUE</p>
        <h2>Loading business workspace…</h2>
      </section>
    );
  }

  return (
    <div style={{ display: "grid", gap: "16px" }}>
      {schemaNotice && (
        <div className="notice notice-warning" role="status">
          {schemaNotice}
        </div>
      )}
      {statusMessage && (
        <div className="notice" role="status">
          {statusMessage}
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <section className="plan-layout">
        {/* Left: Catalogue & Discount Rules */}
        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">
                {businessName.toUpperCase()} · {role.toUpperCase()}
              </span>
              <h2>Catalogue &amp; Discount Rules</h2>
            </div>
            <span className="icon-tile">⊞</span>
          </div>

          <form className="settings-form" onSubmit={handleCreateItem}>
            <label>
              New product or service
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="e.g. Classic Polo Shirt or Tailoring"
                required
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <label>
                Type
                <select
                  value={itemType}
                  onChange={(e) => setItemType(e.target.value as "product" | "service")}
                >
                  <option value="product">Product</option>
                  <option value="service">Service</option>
                </select>
              </label>
              <label>
                Unit price (₦)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={itemPriceNaira}
                  onChange={(e) => setItemPriceNaira(e.target.value)}
                  placeholder="5000"
                  required
                />
              </label>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={allowFractional}
                onChange={(e) => setAllowFractional(e.target.checked)}
              />
              Allow fractional quantities (e.g. 1.5 hrs / 0.25 kg)
            </label>
            <button className="button button-primary" type="submit">
              + Add catalogue item
            </button>
          </form>

          <hr style={{ margin: "20px 0", border: "0", borderTop: "1px solid var(--line)" }} />

          <form className="settings-form" onSubmit={handleCreateRule}>
            <label>
              New discount rule
              <input
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Bulk 10% off (min 5 units)"
                required
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px" }}>
              <label>
                Kind
                <select
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value as "percentage" | "fixed")}
                >
                  <option value="percentage">Percent (%)</option>
                  <option value="fixed">Fixed (₦)</option>
                </select>
              </label>
              <label>
                Value
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={ruleValue}
                  onChange={(e) => setRuleValue(e.target.value)}
                  placeholder={ruleType === "percentage" ? "10" : "500"}
                  required
                />
              </label>
              <label>
                Min qty
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={ruleMinQty}
                  onChange={(e) => setRuleMinQty(e.target.value)}
                  placeholder="Optional"
                />
              </label>
            </div>
            <button className="button button-outline" type="submit">
              + Add discount rule
            </button>
          </form>

          <div style={{ marginTop: "18px" }}>
            <span className="eyebrow">ACTIVE CATALOGUE ({items.length})</span>
            {items.length === 0 ? (
              <p className="muted">No catalogue items yet. Add one above to start creating sales.</p>
            ) : (
              <div className="transaction-list" style={{ marginTop: "8px" }}>
                {items.map((item) => (
                  <div className="transaction-row" key={item.id}>
                    <div className="transaction-main">
                      <div>
                        <strong>{item.name}</strong>
                        <span className="type-pill sale">{item.type}</span>
                      </div>
                      <p>
                        {item.allowFractionalQuantity ? "Fractional qty allowed" : "Whole units"}
                        {categories.find((c) => c.id === item.categoryId)
                          ? ` · ${categories.find((c) => c.id === item.categoryId)?.name}`
                          : ""}
                      </p>
                    </div>
                    <div className="transaction-amount">
                      <strong>
                        {item.unitPriceKobo !== undefined ? formatNaira(item.unitPriceKobo) : "Variants"}
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: SalesService Transactions */}
        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">AUTHORITATIVE SALES SERVICE</span>
              <h2>Sales &amp; Drafts ({sales.length})</h2>
            </div>
            <button className="button button-primary" type="button" onClick={handleCreateDraft}>
              + New draft sale
            </button>
          </div>

          {sales.length > 0 && (
            <div className="transaction-list" style={{ marginTop: "14px" }}>
              {sales.map((sale) => (
                <div
                  key={sale.id}
                  className="transaction-row"
                  style={{
                    cursor: "pointer",
                    background: selectedSaleId === sale.id ? "var(--green-soft)" : "transparent",
                    padding: "12px 10px",
                    borderRadius: "8px",
                  }}
                  onClick={() => setSelectedSaleId(sale.id)}
                >
                  <div className="transaction-main">
                    <div>
                      <strong>{sale.saleNumber}</strong>
                      <span
                        className={`type-pill ${
                          sale.status === "completed"
                            ? "sale"
                            : sale.status === "cancelled"
                              ? "expense"
                              : "allocation"
                        }`}
                      >
                        {sale.status}
                      </span>
                    </div>
                    <p>
                      {sale.lines.length} line{sale.lines.length === 1 ? "" : "s"} · v{sale.version}
                    </p>
                  </div>
                  <div className="transaction-amount">
                    <strong className="sale">{formatNaira(sale.totalKobo)}</strong>
                    {sale.discountTotalKobo > 0 && (
                      <span>Saved {formatNaira(sale.discountTotalKobo)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {selectedSale && (
            <div style={{ marginTop: "18px", paddingTop: "16px", borderTop: "1px solid var(--line)" }}>
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">SELECTED SALE</span>
                  <h3>
                    {selectedSale.saleNumber} ({selectedSale.status})
                  </h3>
                </div>
                <strong>{formatNaira(selectedSale.totalKobo)}</strong>
              </div>

              {selectedSale.lines.length > 0 && (
                <div className="transaction-list" style={{ marginTop: "10px" }}>
                  {selectedSale.lines.map((line) => (
                    <div className="transaction-row" key={line.id}>
                      <div className="transaction-main">
                        <strong>{line.itemSnapshot.catalogItemName}</strong>
                        <p>
                          {(line.itemSnapshot.quantityUnits / QUANTITY_SCALE).toString()} ×{" "}
                          {formatNaira(line.itemSnapshot.unitPriceKobo)}
                          {line.discountApplied
                            ? ` · Discount: -${formatNaira(line.discountKobo)}`
                            : ""}
                        </p>
                      </div>
                      <div className="transaction-amount">
                        <strong>{formatNaira(line.lineTotalKobo)}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedSale.status === "draft" && (
                <>
                  <form className="settings-form" onSubmit={handleAddLine}>
                    <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "10px" }}>
                      <label>
                        Add catalogue item
                        <select
                          value={lineItemId}
                          onChange={(e) => {
                            setLineItemId(e.target.value);
                            setLineVariantId("");
                          }}
                          required
                        >
                          <option value="">Choose item…</option>
                          {items
                            .filter((i) => i.status === "active")
                            .map((i) => (
                              <option key={i.id} value={i.id}>
                                {i.name} (
                                {i.unitPriceKobo !== undefined
                                  ? formatNaira(i.unitPriceKobo)
                                  : "Variants"}
                                )
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Qty
                        <input
                          type="number"
                          min="0.0001"
                          step={selectedItem?.allowFractionalQuantity ? "0.01" : "1"}
                          value={lineQtyText}
                          onChange={(e) => setLineQtyText(e.target.value)}
                          required
                        />
                      </label>
                    </div>

                    {selectedItem?.hasVariants && (
                      <label>
                        Variant
                        <select
                          value={lineVariantId}
                          onChange={(e) => setLineVariantId(e.target.value)}
                          required
                        >
                          <option value="">Choose variant…</option>
                          {itemVariants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} ({formatNaira(v.unitPriceKobo)})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {evaluatedRules.length > 0 && (
                      <div>
                        <span className="eyebrow">DISCOUNT RULES (OPTION C)</span>
                        <div style={{ display: "grid", gap: "6px", marginTop: "6px" }}>
                          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 500 }}>
                            <input
                              type="radio"
                              name="discountRule"
                              checked={selectedRuleId === ""}
                              onChange={() => setSelectedRuleId("")}
                            />
                            No discount
                          </label>
                          {evaluatedRules.map((ev) => (
                            <label
                              key={ev.rule.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                fontWeight: ev.isBestMatch ? 700 : 500,
                              }}
                            >
                              <input
                                type="radio"
                                name="discountRule"
                                checked={selectedRuleId === ev.rule.id}
                                disabled={ev.validationStatus !== "valid"}
                                onChange={() => setSelectedRuleId(ev.rule.id)}
                              />
                              <span>
                                {ev.rule.name}
                                {ev.potentialDiscountKobo !== null
                                  ? ` (-${formatNaira(ev.potentialDiscountKobo)})`
                                  : " (exceeds subtotal)"}
                                {ev.isBestMatch ? " ★ Best match" : ""}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                      <button
                        className="button button-outline"
                        type="submit"
                        disabled={!selectedItem}
                      >
                        + Add line
                      </button>
                      <button
                        className="button button-primary"
                        type="button"
                        disabled={selectedSale.lines.length === 0}
                        onClick={handleCompleteSale}
                      >
                        Complete sale
                      </button>
                    </div>
                  </form>
                </>
              )}

              {selectedSale.status === "completed" && (
                <form className="settings-form" onSubmit={handleCancelSale}>
                  <label>
                    Cancel completed sale (immutable record kept)
                    <input
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Reason for cancellation"
                      required
                    />
                  </label>
                  <button className="button button-danger" type="submit">
                    Cancel sale
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
