/**
 * FundFlox Sales Canonical Payload Hashing
 *
 * Storage-neutral canonical JSON serialization and SHA-256 payload hashing shared by the
 * sales application service and any repository adapter. This module intentionally has no
 * dependency on a specific persistence implementation so the service layer never imports
 * an adapter.
 */

import { createHash } from "node:crypto";
import { SalesInputValidationError } from "./errors";

/**
 * Hardened canonical JSON serialization supporting ONLY:
 * - null
 * - boolean
 * - string
 * - finite numbers (with -0 normalized to '0')
 * - plain objects (with lexicographically sorted keys)
 * - arrays (preserving order)
 *
 * Explicitly rejects:
 * - undefined (at root, in arrays, or nested in objects)
 * - NaN, Infinity, -Infinity
 * - BigInt
 * - Date instances
 * - Circular references
 * - Non-plain objects (Map, Set, RegExp, functions, symbols, class instances)
 */
export function canonicalizeJson(value: unknown, activeAncestors = new Set<object>()): string {
  if (value === null) {
    return "null";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new SalesInputValidationError(
        "payload",
        `Non-finite number '${value}' is not supported in canonical payload.`,
      );
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }

  if (typeof value === "undefined") {
    throw new SalesInputValidationError("payload", "undefined is not supported in canonical payload.");
  }

  if (typeof value === "bigint") {
    throw new SalesInputValidationError("payload", "BigInt values are not supported in canonical payload.");
  }

  if (typeof value === "symbol" || typeof value === "function") {
    throw new SalesInputValidationError(
      "payload",
      `${typeof value} is not supported in canonical payload.`,
    );
  }

  if (typeof value === "object") {
    if (activeAncestors.has(value)) {
      throw new SalesInputValidationError("payload", "Circular reference detected in canonical payload.");
    }
    activeAncestors.add(value);

    try {
      if (value instanceof Date || Object.prototype.toString.call(value) === "[object Date]") {
        throw new SalesInputValidationError(
          "payload",
          "Date instances are not supported; use ISO 8601 strings.",
        );
      }

      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          if (!Object.prototype.hasOwnProperty.call(value, i)) {
            throw new SalesInputValidationError(
              "payload",
              "Sparse arrays are not supported in canonical payload.",
            );
          }
        }
        const items = value.map((item) => canonicalizeJson(item, activeAncestors));
        return `[${items.join(",")}]`;
      }

      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new SalesInputValidationError(
          "payload",
          `Non-plain object '${value.constructor?.name ?? "unknown"}' is not supported in canonical payload.`,
        );
      }

      const sortedKeys = Object.keys(value).sort();
      const entries = sortedKeys.map(
        (key) => `${JSON.stringify(key)}:${canonicalizeJson((value as Record<string, unknown>)[key], activeAncestors)}`,
      );
      return `{${entries.join(",")}}`;
    } finally {
      activeAncestors.delete(value);
    }
  }

  throw new SalesInputValidationError("payload", `Unsupported value type '${typeof value}'.`);
}

/**
 * Computes deterministic SHA-256 hash of a canonicalized payload directly without silent value stripping.
 */
export function computePayloadHash(payload: unknown): string {
  const canonical = canonicalizeJson(payload);
  return createHash("sha256").update(canonical).digest("hex");
}
