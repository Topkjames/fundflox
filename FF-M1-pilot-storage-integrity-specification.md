# FF-M1 — Pilot Storage Integrity and Sales Settlement, Revision 3.3.3

**Status:** Planning specification only; based on read-only repository inspection.
**Implementation:** Not authorised by this document. Explicit human approval is required before coding.
**Revision:** 3.3.3 — corrects Web Lock request compatibility and finalizes settlement/backup specifications.
**Predecessor:** Revision 3.3.2.

Revision 3.3 amends the existing Revision 3.2 specification; it does not create a competing design or authorise implementation. All accepted storage-integrity, compatibility, and backup-preservation decisions remain in force except where this revision adds the approved sales-settlement requirements below.

### Revision 3.3 change log

- Defined the approved Record Sale settlement choices, amount-paid defaults, partial-payment behavior, and explicit On Credit behavior.
- Approved Clear owed bill as a confirmed actual-payment entry against the original sale, including partial settlement and cancellation safety.
- Defined the future dedicated Debt page as out of the first implementation milestone and kept pilot customer identity to an optional trimmed sale snapshot.
- Classified v1 sales with no payment entries as Unverified historical balances; prohibited inferred paid/credit status and silent loss of unfamiliar properties.
- Reaffirmed immutable sale totals, append-only payment history, integer-kobo arithmetic, and atomic migration/replacement.
- Retained the Revision 3.2 byte-exact uploaded-backup preservation correction and all earlier accepted storage-integrity decisions.

### Revision 3.3.1 change log

- Resolved zero-payment behavior: actual channels require Amount paid greater than zero; On Credit is required when no money is received.
- Added a complete proposed v2 schema and evaluated controlled v1-to-v2 migration, explicit confirmation, atomic persistence, single-writer, backup, and recovery rules.
- Replaced the single first-milestone implementation proposal with Stage 0 through Stage 4 approval boundaries.

### Revision 3.3.2 change log

- Required a verified downloadable v1 backup before the same-key migration and defined owner-reselection recovery after reload.
- Defined separate v1, v2, and new-installation lifecycles without automatic conversion.
- Protected migrated v2 data from older application tabs and defined explicit, validated downgrade behavior.
- Resolved zero-total sales with a dedicated v2 settlement state and preserved historical v1 zero-total records.
- Defined `owner-reviewed` as inspection-only status that changes no financial value or payment history.

### Revision 3.3.3 change log

- Removed `signal` from the `navigator.locks.request` options and explicitly retained the holding-promise release model.
- Completed the v2 settlement union and added negative validation coverage for every variant.
- Clarified that downloaded v1 backups are external owner-retained artifacts and must be re-selected and verified after browser closure/reload.

### Revision 3.2 change log

- Clarified that uploaded backups retain their original `File`/bytes separately from the decoded parse text.
- Required byte-for-byte export of uploaded backups when parsing, compatibility review, validation, cancellation, or persistence does not complete.
- Retained the original upload until successful restore or explicit discard, including retries and in-app navigation.
- Kept the Revision 3.1 `localStorage` JavaScript-string export rules unchanged and distinct from uploaded-file byte preservation.
- Finalized `operatingDayOverrides` compatibility: missing and explicitly `null` are each accepted for v1 and both become `{}`; other malformed values remain rejected under the approved validation contract.
- Clarified the implementation sequence and traceability: test the missing and explicit-`null` cases separately, add no other compatibility or normalization behavior, and inventory every ledger mutation and persistence pathway before completing the coordinator.

## 1. Objective

FF-M1 protects the existing FundFlox shop pilot and its browser-stored financial records.

The milestone will:

- strengthen validation of the version-1 ledger
- record new sales as fully paid, partially paid, or intentionally on credit without inventing receipts
- preserve immutable sale totals and append-only payment history while calculating outstanding balances
- distinguish saved, unsaved, corrupted, unavailable, and recovering states
- prevent a storage write failure from being reported as success
- make JSON restoration atomic
- prevent direct deletion of completed sales and expenses
- preserve payments attached to those records
- preserve existing browser data and the `fundflox.pilot.ledger.v1` key

The existing version-1 ledger shape and financial calculations must not change.

## 2. Existing behavior

### 2.1 Storage

The dashboard loads `fundflox.pilot.ledger.v1` during its startup effect:

- [app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:129)
- `localStorage.getItem(STORAGE_KEY)`
- `validateLedgerData(JSON.parse(saved))`
- `createEmptyLedger()` if no saved ledger exists

The current startup code tests `saved` by truthiness, so an empty-string value is treated like a missing key. FF-M1 must use `saved === null` to distinguish a missing key from a present but invalid value.

The startup effect does not retain the raw string if parsing or validation throws. Since `ready` remains false, the normal ledger persistence effect is not reached during the initial failed load; however, recovery currently assigns a candidate ledger to state and enables the normal effect, which can overwrite the original malformed value without first writing the candidate successfully.

The startup recovery screen also offers “Start fresh” and calls `localStorage.removeItem(STORAGE_KEY)`. This can destroy the only copy of a corrupted ledger. FF-M1 must remove this delete-based flow and replace it with an explicit, confirmed replacement operation that writes the chosen valid candidate (or empty version-1 ledger) before updating active state.

Every ledger change starts a write effect that calls `localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger))`:

- [app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:163)

The write effect currently catches failure and changes `storageWarning`, but it does not expose a durable distinction between saved and unsaved ledger state.

### 2.2 Validation

[validateLedgerData](/d:/For%20Ubuntu/topk-james/fundflow/lib/pilot/ledger.ts:212) validates:

- supported ledger version
- business-name and goal types
- operating-weekdays shape
- operating-day override dates and booleans
- top-level array types
- individual sale, expense, and allocation types
- individual payment types
- positive integer kobo
- payment dates and totals
- duplicate top-level sale, expense, and allocation IDs

The current validator does **not** check global uniqueness of payment IDs, payment-to-record ID collisions, or non-empty descriptive strings. The current record-creation UI trims and requires sale/expense description and category and allocation purpose, but old valid version-1 ledgers are defined by the validator and may contain empty strings for these fields. In-memory payment, sale, expense, and allocation IDs are created through `newId()` using `crypto.randomUUID()` where available and a timestamp/random fallback otherwise.

The only approved `operatingDayOverrides` compatibility exceptions are:

- [tests/pilot/ledger.test.ts](/d:/For%20Ubuntu/topk-james/fundflow/tests/pilot/ledger.test.ts)

The validator constructs known fields into new objects and does not preserve unknown properties. Missing `operatingDayOverrides` currently becomes `{}`, and explicitly `null` must also produce `{}` for v1. Because that projection could discard future data, FF-M1 must scan for unknown properties before calling the validator and protect unfamiliar data for review. Test omitted and explicitly `null` properties as separate cases. Every other malformed `operatingDayOverrides` value follows the approved object/date/boolean validation contract and is rejected; do not add another missing/null exception, coercion, or normalization rule.

### 2.3 Backup restoration

[importBackup](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:353) reads a file, parses JSON, validates it, requests confirmation, and assigns the candidate ledger to React state.

[exportBackup](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:322) exports the current React ledger.

There is no phase where restoration is independently tested for storage persistence. A validated candidate can therefore become in-memory state even if the subsequent browser write fails.

### 2.4 Record deletion

[removeTransaction](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:394) deletes:

- a sale and all of its payments
- an expense and all of its payments
- an allocation

The delete control is rendered by [TransactionRow](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:805):

- [app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:831)

This conflicts with the requirement that completed financial records remain traceable.

### 2.5 Repository inspection findings for Revision 3

Read-only inspection confirmed:

- The ledger interfaces and validator are in [lib/pilot/ledger.ts](/d:/For%20Ubuntu/topk-james/fundflow/lib/pilot/ledger.ts): `LedgerData`, `LedgerSale`, `LedgerExpense`, `LedgerAllocation`, `LedgerPayment`, `createEmptyLedger`, and `validateLedgerData`.
- The existing storage key is `fundflox.pilot.ledger.v1`; the theme uses a separate key.
- `Home` has three storage-related effects in [app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx): startup read (around line 129), theme persistence (around line 151), and whole-ledger persistence (around line 163). The WorkSphere effect only scrolls its message list.
- The ledger persistence effect serializes the whole React `ledger` snapshot after state changes. It catches write exceptions but does not track a persisted revision.
- Ledger writes originate from `savePayment`, `saveEntry` (sale, expense, allocation), `updateSettings`, `toggleSelectedOpenDay`, backup restore, recovery restore, start-fresh, and `removeTransaction`.
- The storage startup/recovery and normal backup restore paths assign React state directly; the recovery “Start fresh” path calls `removeItem`.
- JSON export serializes the current React ledger. CSV export derives rows from the same ledger. Neither export reads the stored value.
- The current storage load uses a truthiness check (`saved ? ... : ...`) and therefore confuses a present empty string with a missing key.
- There is no `storage` event listener, Web Locks API usage, cross-tab stale check, or single-writer coordination in the repository.
- Ledger IDs are generated by `newId()` in `app/page.tsx` using `crypto.randomUUID()` where available and a timestamp/random fallback. This helper is also used for WorkSphere message IDs. Ledger creation sites are `savePayment` and `saveEntry`.
- Existing tests are under `tests/pilot/`; `tests/pilot/ledger.test.ts` contains a populated sale/expense/allocation fixture and a missing-operating-day-overrides compatibility test. There are no storage-coordinator or browser tests.
- `README.md` accurately describes current-device browser storage, manual JSON backup, no sign-in, and no cloud sync. It must remain accurate and should receive a narrow FF-M1 clarification only if implementation changes the save wording.
- Vitest is configured with the Node environment and tests `tests/**/*.test.ts`. No browser-test framework or browser-testing dependency is configured.

No behavior for cross-tab coordination, unfamiliar properties, or save revisions is verified to exist today.

## 3. Problems identified

1. A successful in-memory state update can occur even though `localStorage.setItem` fails.
2. Storage startup errors are conflated with corrupt JSON and invalid ledger data.
3. There is no distinct “new installation” state; an empty in-memory ledger can look like persisted data.
4. The validator does not reject duplicate payment IDs, and new global uniqueness rules could reject data accepted by the existing version-1 validator.
5. Stricter non-empty description/category rules could reject data accepted by the existing version-1 validator.
6. Restoration reports success before persistence is verified.
7. Recovery can enable the ordinary persistence effect and overwrite corrupted stored data.
8. Direct deletion removes completed sales or expenses and their linked payment history.
9. Unsaved-state safety and revision ordering are not explicit.
10. Backup export includes the current React ledger, but the UI does not identify whether it includes unsaved changes.

## 4. Proposed design

### 4.1 Minimal storage boundary and coordinator

Use an injected storage interface in `lib/pilot/storage.ts`:

```typescript
export interface PilotLedgerStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
```

It intentionally has no `removeItem`, because FF-M1 has no safe need to delete the ledger key. Explicit replacement writes a confirmed candidate; it never clears the key first.

The storage module provides the injected adapter, startup/backup parsing, compatibility classification, and validation entry point. A small `PilotLedgerCoordinator` (recommended in `lib/pilot/ledgerCoordinator.ts`) owns the authoritative in-memory ledger, revisions, writer/stale gate, and every ledger `setItem` call through `commit`, `retryLatest`, and `replace`. It receives the adapter and a stable writer-ownership signal. It has no React import and can be tested with fake storage.

The browser component owns:

- acquiring/releasing the browser lock;
- subscribing to browser storage events;
- rendering coordinator snapshots;
- routing all ledger mutations through the coordinator.

Do not introduce a general persistence framework, async queue, database abstraction, or dependency.

`getItem` and `setItem` are synchronous. If `setItem` throws, keep the current in-memory candidate and leave `persistedRevision` unchanged. The coordinator must distinguish thrown storage access from invalid data. No component or effect may call the adapter's `setItem` directly.

### 4.2 Storage state model

The UI should use an explicit state model rather than separate ambiguous strings. The state must track the active ledger, the active revision, and the latest successfully persisted revision.

```typescript
type PilotStorageStatus =
  | { state: "loading" }
  | { state: "new"; ledger: LedgerData; revision: number; persistedRevision: null }
  | { state: "saved"; ledger: LedgerData; revision: number; persistedRevision: number }
  | { state: "unsaved"; ledger: LedgerData; revision: number; persistedRevision: number | null; reason: string }
  | { state: "corrupted"; rawValue: string; reason: string }
  | { state: "compatibility-review"; rawValue: string; reason: string; paths: readonly string[] }
  | { state: "unsupported-version"; rawValue: string; version: unknown }
  | { state: "unavailable"; reason: string }
  | { state: "stale"; ledger: LedgerData | null; protectedRawValue: string | null; revision: number | null; persistedRevision: number | null; hasUnsavedChanges: boolean; externalRawValue: string | null }
  | { state: "restoring"; previous: PilotStorageStatus; candidate: LedgerData };

type PilotCoordinatorSnapshot = {
  storage: PilotStorageStatus;
  writerAccess: { state: "acquiring" } | { state: "owner" } | { state: "read-only"; reason: string };
  operationError: string | null;
  recoveryCandidate: LedgerData | null;
};
```

`storage` is the primary ledger/persistence condition. `writerAccess` is orthogonal: a tab may have `storage.state === "saved"` and `writerAccess.state === "read-only"`, or be read-only while showing protected/corrupted data. Do not replace an `unsaved`, `corrupted`, `compatibility-review`, or `unsupported-version` state with a generic read-only state. `operationError` reports a blocked storage check without fabricating a persistence transition. `recoveryCandidate` holds a validated replacement separately until its write succeeds.

The state model must distinguish:

| State | Meaning |
|---|---|
| Loading | Startup read or restore preparation is in progress |
| New | The key was confirmed missing; an empty ledger exists only in memory and has not been persisted |
| Saved | The active revision equals the latest successfully persisted revision, or the exact stored ledger was successfully read and validated |
| Unsaved | An active in-memory ledger revision has not been persisted successfully |
| Corrupted | `getItem` returned a non-null raw value, but parsing or validation failed; retain the exact raw string |
| Compatibility review | Version 1 is structurally recognizable but has unknown properties; keep raw value and prohibit writes |
| Unsupported version | Missing or non-1 version cannot be safely interpreted; preserve raw value and prohibit writes |
| Unavailable | Initial `getItem` threw before storage could be inspected; no ledger is assumed and the raw value is unknown |
| Stale | A different raw ledger value was observed; stop writes and preserve any in-memory edits |
| Restoring | A candidate has been parsed and validated; the previous status and active/storage values remain available until replacement succeeds |

Writer access must separately distinguish acquisition in progress, the lock owner, and a read-only tab (lock held elsewhere, API unavailable, or acquisition error). Display the read-only reason without changing the primary storage state. No editing or ledger writes are permitted while access is `acquiring`.

The new installation starts in `new`, not `saved`. Do not automatically write `createEmptyLedger()` during startup. The first user ledger mutation enters `unsaved`; if its write succeeds, revision 1 (or the next revision) becomes `saved`, otherwise it stays `unsaved`. If the user explicitly chooses “Start fresh” while resolving protected data, persist the empty version-1 ledger first and mark it saved only after `setItem` succeeds.

The original raw string must remain available in corrupted, compatibility-review, and unsupported-version states. Disable normal ledger mutations and ordinary persistence in all three. Provide a raw export path that does not parse or reserialize the value.

A successful write may make a state transition to `saved` only if the written revision is still the latest active revision.

A failed ordinary ledger write after an active ledger has been established must leave the candidate in coordinator memory and make its latest revision `unsaved`; the user-facing reason can say “Unsaved changes — storage unavailable.” A failed replacement/recovery write must not activate the candidate: preserve the prior protected/active state and raw value, retain the validated candidate separately for retry/export, and report that recovery did not complete.

`unavailable` is reserved for the initial read failure before a ledger can be classified. It is not a synonym for a later failed write. A later baseline-read failure blocks that operation without replacing the current coordinator state; expose an explicit storage-check error. If a persistence attempt for an established active ledger fails, the state is `unsaved`. External data changes transition to `stale`.

It must never set `saved` or display “Saved in this browser” after `setItem` throws. State shown to the user must also make read-only and stale status visible.

### 4.3 Ledger validation

The implementation must extend [validateLedgerData](/d:/For%20Ubuntu/topk-james/fundflow/lib/pilot/ledger.ts:212) without rewriting or rounding historical values.

#### Ledger version

- Classify a missing or unsupported `version` as `unsupported-version`, not as an empty ledger.
- Continue accepting only `version: 1`.
- Do not infer that JSON with another shape is version 1 or silently convert it.

#### Unknown-property compatibility scan

Before calling the current projection-producing `validateLedgerData`, inspect the parsed JSON object against explicit allow-lists. This is necessary because that validator constructs known fields and drops unknown ones.

Recognized version-1 properties are:

```text
ledger:
  version, businessName, dailySalesGoalKobo, operatingWeekdays,
  operatingDayOverrides, sales, expenses, allocations
sale:
  id, date, description, category, totalKobo, payments
expense:
  id, date, description, category, amountKobo, payments
allocation:
  id, date, purpose, amountKobo
payment:
  id, date, amountKobo, method
```

The ledger-level settings are the listed root fields, not a nested `settings` object. Keys inside `operatingDayOverrides` are date values and are not unknown schema properties; they still must pass the existing date/boolean validation.

Policy:

- Unknown property at ledger root, settings/root fields, sale, expense, allocation, or payment: classify as `compatibility-review`, retain the raw string, report the unknown JSON paths, and block ordinary mutation/persistence.
- A present but unparsable JSON string, or a known version-1 shape that fails existing validations, is `corrupted`.
- A known-property version-1 object that passes the existing validator is valid v1 data.
- Missing/non-1 version is `unsupported-version`; retain raw data and use the compatibility-review recovery UI, but keep the distinct reason/version for clear reporting.
- Startup and backup import use the same parse → version → unknown-property scan → v1 validation sequence.
- Do not pass an object with unknown fields through the current projection validator and then save the projected result.
- Offer raw export for unfamiliar startup data and unfamiliar uploaded backups. A backup with unfamiliar fields must not become the active ledger or overwrite storage.
- Recovery from compatibility review requires a known-compatible v1 backup or an explicit, confirmed replacement with an empty ledger. Preserve and offer the original raw export until a replacement write succeeds.

This keeps existing valid version-1 records readable while preventing an older app from deleting fields written by a newer app. A future version that adds persisted properties must deliberately update its schema/version policy and explicitly support older versions. FF-M1 adds no automatic migration framework.

JSON parsing necessarily produces JavaScript strings/objects, not the original file byte stream. The raw localStorage string can be preserved exactly as a string. Duplicate JSON object member names are not reliably observable after `JSON.parse`; detecting them would require a separate parser and is not included in FF-M1. The original raw string remains exportable until explicit replacement, limiting the damage from this parser limitation.

#### Top-level settings

Validate:

- `businessName` is a string
- `dailySalesGoalKobo` is a non-negative safe integer
- `operatingWeekdays` is a non-empty array of unique integers from 0 through 6
- `operatingDayOverrides` is absent, explicitly `null`, or an object whose keys are valid dates and values are booleans; absent and `null` each resolve to `{}`
- `sales`, `expenses`, and `allocations` are arrays

The complete `operatingDayOverrides` compatibility contract for `version: 1` is:

```text
missing operatingDayOverrides -> empty object
explicit null operatingDayOverrides -> empty object
```

Missing and explicit `null` are two separate accepted input cases and must have separate tests. Every other malformed `operatingDayOverrides` value follows the approved validation contract and is rejected: arrays, strings, numbers, booleans, and objects with invalid date keys or non-boolean values are not accepted. Do not infer additional compatibility cases, add coercion, or normalize other values. This is not a general migration and must not alter monetary values or existing records.

`businessName` may remain an empty string because `createEmptyLedger()` permits it.

#### IDs and backward compatibility

The existing validator already requires sale, expense, allocation, and payment IDs to be non-empty strings. It already rejects duplicate IDs among the combined top-level sales, expenses, and allocations. Preserve those existing checks.

The existing version-1 validator does not require payment IDs to be unique relative to other payment IDs or top-level IDs. Therefore, a new global uniqueness check during stored-ledger load or backup restore could reject a previously accepted, legitimate version-1 ledger and make it inaccessible. FF-M1 must not impose that stricter rule on historical version-1 data.

Safest resolution:

- retain the existing top-level cross-type uniqueness rule;
- retain the existing non-empty ID checks;
- do not rewrite or reassign historical identifiers;
- do not reject an otherwise valid existing version-1 ledger solely because payment IDs collide;
- prevent a newly generated record/payment ID from colliding with any ID in the coordinator's latest ledger, using its bounded coordinator-controlled allocator;
- if a legacy payment-ID collision is found, preserve it and expose a non-blocking diagnostic only if the UI can do so without disrupting FF-M1.

The collision check for newly created IDs is prevention, not a migration or a mutation of existing data. The generator should retry a bounded number of times and surface an error if it cannot produce a unique ID.

#### Descriptive strings and backward compatibility

The existing validator requires sale description/category, expense description/category, and allocation purpose to be strings, but does not require them to be non-empty or trim them. The current record-creation UI trims these fields and requires them for new records.

Do not tighten version-1 load or restore validation to reject empty or whitespace-only historical descriptive strings. Such records are accepted by the actual existing validator and could already exist in localStorage or backups. Do not trim, normalize, or replace these historical values.

For new record creation, retain the current UI validation and trimming behavior. Missing or non-string required fields remain invalid under `validateLedgerData`; empty strings remain accepted for legacy compatibility where the existing validator currently accepts them.

#### Nested kobo values

Validate all persisted monetary values using the existing integer-kobo rules:

- `dailySalesGoalKobo`
- sale `totalKobo`
- expense `amountKobo`
- allocation `amountKobo`
- every sale or expense payment `amountKobo`

Each value must:

- be a `number`
- be `Number.isSafeInteger`
- be non-negative

Do not convert floats or strings during restoration.

The existing monetary boundary may remain in [lib/finance/money.ts](/d:/For%20Ubuntu/topk-james/fundflow/lib/finance/money.ts:12). Validation must not duplicate naira conversion or rounding.

#### Payment integrity

A payment must:

- have a valid non-empty ID
- have a valid date key
- have a valid payment method
- have positive kobo
- not be dated before the source sale or expense
- not cause the source payment total to exceed the source amount

The existing `validatePaymentTotal` helper should remain the single shared payment-integrity boundary.

#### Date validation

The existing strict `YYYY-MM-DD` Gregorian check must be retained for:

- ledger sale, expense, allocation, and payment dates
- selected operating-day override keys

The browser must not accept impossible dates such as `2026-02-30`.

#### Invalid or missing required fields

Preserve the actual version-1 validator’s current required-field rules:

- missing or incorrectly typed required properties fail validation;
- existing empty-string acceptance for descriptive fields remains unchanged;
- empty `businessName` remains valid;
- the two approved compatibility cases are a missing `operatingDayOverrides` and an explicitly `null` value, and both become `{}`;
- no additional missing-field or null default is introduced.

Do not default missing IDs, dates, methods, arrays, or monetary values. Do not normalize or repair historical records during validation.

### 4.4 Storage write flow

Use a monotonically increasing integer `activeRevision` for every accepted ledger mutation. Track `persistedRevision` separately; it is `null` for a new installation until the first write succeeds.

These revision numbers are session metadata only and must not be added to or change the version-1 JSON shape. A valid existing ledger can start with `activeRevision = persistedRevision = 0`. A new missing-key ledger starts with `activeRevision = 0` and `persistedRevision = null`. Each mutation increments the active revision. A successful restore or explicit empty-ledger replacement is itself a new active revision (the prior active revision plus one, or revision 1 when no active ledger exists); after its `setItem` succeeds, that same revision becomes persisted.

#### One authoritative coordinator

Use one synchronous `PilotLedgerCoordinator` as the only authority for ledger state and writes. The coordinator is non-React code and owns the latest complete in-memory ledger, active and persisted revisions, a known-storage baseline, startup classification, writer/stale gate, and `commit`, `retryLatest`, `replace`, and recovery-replacement retry operations. The baseline is the exact raw value from a successful read or write; `null` means a successful read confirmed the key is missing, while an unavailable read means the baseline is unknown. It receives the injected storage interface and a stable writer-ownership signal. It has no React import and can be tested using fake storage.

The browser component owns writer-lock acquisition/release, the storage-event listener, rendering coordinator snapshots, and routing all ledger mutations through the coordinator. After every operation, the coordinator first completes its internal authoritative state transition, then publishes an immutable snapshot for React subscribers. React receives and renders snapshots only; render closures/effects must not become a second source of truth or a ledger-writing mechanism. Do not retain both a reducer and a separate mutable coordinator as competing sources of truth.

Before implementation, the implementation phase must identify every ledger mutation pathway, including startup no-write handling, `savePayment`, `saveEntry` for sales/expenses/allocations, `updateSettings`, `toggleSelectedOpenDay`, every allocation action, backup restore, recovery restore, explicit start-fresh replacement, and `removeTransaction` if retained as a guarded allocation action. The inventory must distinguish direct React/state mutations, effects, handlers, restoration/recovery paths, and any other persistence or state-update mechanism that can alter the ledger.

When the coordinator is implemented, every ledger mutation pathway in that inventory must route through `commit(mutator)` or the explicitly approved recovery operations (`replace`/retry), and every competing ledger persistence mechanism must be removed. In particular, no mutation handler or `useEffect` may call `localStorage.setItem`, no ordinary or recovery effect may persist a React ledger snapshot directly, no backup/recovery/start-fresh path may activate in memory before persist success, and no duplicate reducer/coordinator or separate in-memory ledger may remain as a competing source of truth. Theme persistence remains separate and out of scope. The coordinator remains testable without mounting React or depending on render/effect timing.

`commit(mutator)` must synchronously:

1. Confirm writable classification and that this tab owns the writer lock.
2. Read the latest ledger from coordinator memory, never from a render closure.
3. Compare `storage.getItem(STORAGE_KEY)` with the known-storage baseline from the last successful read/write. If they differ, mark stale and refuse to write. A read exception blocks the operation and reports a storage-check error without changing the existing coordinator state; it is not the initial `unavailable` state.
4. Apply the mutator to the latest coordinator-owned ledger. For each new sale, expense, allocation, or payment ID, use an allocator provided inside this coordinator-controlled mutation path, seeded from all IDs in the latest ledger and tracking IDs already allocated in the candidate.
5. The allocator checks every existing sale, expense, allocation, and payment ID, including cross-category collisions. It retries against a bounded number of generated candidates. If no unique ID is obtained, fail explicitly before changing coordinator state or calling storage; preserve the prior ledger and revision. Never rewrite historical IDs.
6. Validate the complete candidate under existing v1 business rules without rewriting historical values.
7. Increment active revision and store the complete candidate as the coordinator's authoritative current ledger before any React snapshot is published.
8. Serialize and call the injected storage's `setItem`.
9. Only after `setItem` returns, advance persisted revision and update the known-storage baseline to the exact serialized value. On failure after an established ledger exists, keep the candidate/current revision in memory, leave persisted revision and baseline unchanged, and set state to `unsaved`.
10. Publish a snapshot only after the coordinator has finalized the internal state for this operation. Include an explicit reason/error and offer retry/export when unsaved.

Two calls before React rerenders execute sequentially against coordinator memory: the second mutator sees the first candidate, and its ID allocator sees all IDs from the first. Do not queue stale candidates.

`retryLatest()` must first call `getItem` and compare the current raw value with the known-storage baseline. If the read throws, retain the unsaved ledger and report the retry as blocked by a storage-check error. If the value differs, transition to `stale`, preserve the in-memory candidate, and do not write. Only when the value equals the expected baseline may retry serialize and write the latest complete ledger/revision; it must never use a render-captured candidate. A failed `setItem` leaves the state `unsaved`; success updates `persistedRevision` and baseline. “Saved in this browser” is derived only from `activeRevision === persistedRevision` after a successful write/read classification.

For backup replacement, `replace(candidate)` is a separate explicit operation: require a validated candidate and confirmed user intent; require the writer lock; reread storage and compare it with the known startup/persisted raw baseline; refuse and mark stale on mismatch; then persist the candidate and update coordinator memory/React snapshot only after `setItem` succeeds. When the original value is corrupted or unfamiliar, retain it as protected raw data until the candidate write succeeds. If startup storage was unavailable, do not replace while the current raw value remains unknown: retry the read and classify it first.

If replacement persistence fails, do not activate the candidate and do not change the protected/active state or raw baseline. Keep the validated candidate as a separate in-memory recovery candidate and report that recovery failed. Offer an explicit `retryReplacement()` that performs the same baseline check before retrying, or allow the user to export/reselect the candidate; do not describe the restore as successful.

`localStorage.setItem` is synchronous. Revision checks are still required for truthful status, but stale React closures are prevented by routing every mutation through this synchronous coordinator, not by adding an asynchronous queue.

Theme persistence remains separate from financial ledger persistence.

Normal ledger commits are blocked in `loading`, `corrupted`, `compatibility-review`, `unsupported-version`, initial `unavailable`, `stale`, and `restoring`, and whenever `writerAccess.state !== "owner"`. A missing key is `new`, not saved; the first user mutation may commit. A later write failure transitions an established active ledger to `unsaved`, not `unavailable`.

### 4.5 Unsaved-state protection

The UI must:

- keep the latest complete ledger in coordinator memory after write failure
- allow navigation among overview, activity, and plan pages
- treat React state as a render snapshot, not the source of mutation data
- export the coordinator's current in-memory ledger
- warn before restore attempts if unsaved changes exist
- preserve the unsaved ledger if a restore fails or is cancelled
- prevent ordinary mutation and persistence while storage is corrupted, unsupported, unfamiliar, unavailable, read-only, stale, or restoring
- provide raw-data export while corrupted, unsupported, or unfamiliar storage is unresolved
- offer an explicit confirmed replacement path without silently discarding the original

Restore must not assign its candidate directly to the central ledger until:

- validation succeeds
- explicit confirmation succeeds
- persistence succeeds

If the candidate cannot be persisted:

- keep the active ledger unchanged
- retain the original stored raw value
- do not report restore success
- allow export and retry

When storage is corrupted, unsupported, or unfamiliar, provide these recovery paths:

1. **Restore from a known-compatible backup:** run the same compatibility preflight and v1 validation; confirm replacement; persist the candidate; activate only after successful write. The original protected value remains until then.
2. **Replace with an empty ledger:** explicitly confirm that the original value will be replaced; persist `createEmptyLedger()` first; activate and mark saved only after successful write.
3. **Preserve and exit:** export the original raw string and leave storage untouched until a compatible application or deliberate decision is available.

Provide a separate “Export original stored data” action for corrupted, unsupported, or unfamiliar `localStorage` values. It must download the exact raw string obtained from `getItem`, not parsed JSON or a newly serialized object. Keep that raw string in memory until a replacement write succeeds. If startup `getItem` throws, classify storage as unavailable, not corrupted; the original value is unknown and cannot be raw-exported.

The UTF-8/UTF-16LE rules below apply only to the JavaScript string read from `localStorage`. They do not preserve an uploaded file's original bytes; uploaded files use the separate byte-preservation rules in Section 4.6.

For a well-formed Unicode string, export the exact JavaScript string as UTF-8 text with no byte-order mark, JSON wrapper, added newline, normalization, trimming, or reserialization. Use a distinct filename such as `fundflox-original-storage-YYYY-MM-DD.txt`. `localStorage` does not retain or expose an original file byte stream, so this preserves the raw string, not any source file's prior bytes.

#### Lossless export when raw data contains an unpaired surrogate

Ordinary UTF-8 text cannot preserve an unpaired UTF-16 surrogate code unit. If the stored JavaScript string contains any unpaired high or low surrogate, export the entire string using this exact format:

Treat a high surrogate (`0xD800`–`0xDBFF`) as paired only when immediately followed by a low surrogate (`0xDC00`–`0xDFFF`). A low surrogate is paired only when immediately preceded by a high surrogate. If any high or low surrogate is unpaired by these rules, use the UTF-16LE format below.

- Encode each JavaScript UTF-16 code unit independently as two bytes, little-endian: low byte first, then high byte.
- Do not add a byte-order mark, header, JSON wrapper, terminator, or newline.
- The output length is exactly `2 * rawValue.length` bytes.
- Use MIME type `application/octet-stream` and filename `fundflox-original-storage-YYYY-MM-DD.utf16le`.
- Preserve valid surrogate pairs as their two original code units; do not combine, normalize, or replace any code units.

To reconstruct the exact JavaScript string, read the file as bytes; reject an odd byte count; for each adjacent pair compute `unit = byte[i] | (byte[i + 1] << 8)`; then build the string from those 16-bit units in bounded chunks (for example `String.fromCharCode` over chunks). Do not use a Unicode-scalar UTF-8 conversion or a decoder that replaces unpaired surrogates. This reconstructs the original sequence of JavaScript code units exactly.

While in `corrupted`, `compatibility-review`, or `unsupported-version` state, no ordinary commit may call `setItem` for the ledger key. This gate remains until explicit successful recovery/replacement. Startup must never overwrite protected data with `createEmptyLedger()`.

Startup classification and writer ownership must be established before exposing an editable state. Do not rely on a later React effect to repair an unsafe initial write.

If the initial storage read is unavailable, do not initialize the application as an empty saved ledger. Show an unavailable/recovery state and explain that stored data could not be inspected. A user may prepare a validated restore candidate, but do not write a replacement while the existing raw value remains unknown: retry `getItem`, classify the result, and only then allow the explicitly confirmed replacement against the observed baseline.

#### Save-status wording

- **Saved in this browser:** the current active revision was accepted by `localStorage.setItem`, or the exact stored value was successfully read and validated.
- **Unsaved changes:** a write for the latest active revision failed; use a reason such as “Unsaved changes — storage unavailable.” Never transition this established-ledger state to `unavailable`.
- **Storage unavailable:** initial `getItem` failed before a ledger could be inspected. For a later baseline-read failure, retain the current state, block the attempted operation, and display a separate storage-check error.
- **Corrupted data — recovery required:** a present stored string could not be parsed or validated.
- **Compatibility review required:** a future version or unfamiliar properties are protected.
- **Read-only — another tab is active** / **Read-only — browser coordination unavailable:** editing is disabled.
- **Ledger changed elsewhere — review required:** this tab's snapshot is stale.

“Saved in this browser” means only that the browser accepted the current localStorage value. It does not mean cloud backup, cross-device availability, guaranteed permanence, or protection from browser data clearing or device loss. Keep the README's manual backup warning.

### 4.6 Atomic backup restoration

#### Preserve uploaded bytes independently from parse text

The selected backup has two separate representations:

- `originalFile`: retain the original immutable browser `File` object, or an equivalent immutable copy of its complete byte sequence.
- `parseText`: decode a separate read of those bytes for JSON parsing, version classification, compatibility scanning, and validation.

The parse representation must never replace or regenerate `originalFile`. Before decoding, retain the original `File` (and, if the implementation reads/copies bytes, keep an immutable byte-for-byte copy). Decode using strict UTF-8 for the existing JSON backup format. A UTF-8 BOM may be removed from a parse-only string before `JSON.parse`; do not remove it from the retained file/bytes. Invalid UTF-8 is a rejected backup, not permission to parse replacement characters; retain and offer the original bytes for export.

If restore is rejected, unfamiliar, unsupported, invalid, cancelled, or fails persistence, keep the original `File`/bytes available and offer “Export original uploaded backup.” Export the retained `File` or exact byte copy directly, without text encoding/decoding, JSON serialization, BOM changes, or any byte normalization. The downloaded file's contents must be byte-for-byte identical to the selected file, including its BOM and any invalid UTF-8 sequences.

Keep the selected upload available until either (a) the restore has been persisted and the candidate activated successfully, or (b) the user explicitly discards that upload. A failed or cancelled restore must not clear it. If the user selects a different backup while one remains pending, require explicit discard/replace confirmation; do not silently drop the previous original file.

Keep the pending upload in app-scoped runtime state, not only in the file input or a transient component value, so rerenders and in-app navigation cannot drop it. A full page reload or browser-context termination destroys in-memory `File` references; cross-reload durable staging is not introduced by this narrowly scoped correction. If that occurs before completion, require the user to select the file again and do not imply that the old upload was successfully discarded or restored.

#### Restore sequence

The exact restore sequence is:

1. Retain the selected `File` as `originalFile`.
2. Read its bytes (for example with `arrayBuffer`) and retain the exact bytes independently of parsing.
3. Decode a separate view of those bytes as strict UTF-8 `parseText`; handle a recognized BOM only in the parse-only view.
4. Parse JSON from `parseText`.
5. On decode or parse failure, report an invalid backup; do not touch active state or storage, and retain/export the original file bytes.
6. Classify the version before projection. Only version 1 proceeds to the property compatibility scan; unknown/missing/future versions enter protected compatibility review and remain raw-exportable from `originalFile`.
7. Scan all recognized object levels for unfamiliar properties before calling `validateLedgerData`. If unfamiliar properties exist, do not project, activate, or persist the backup; retain `originalFile` and offer exact byte export.
8. Pass a familiar version-1 object to `validateLedgerData`; check complete structural, date, monetary, ID, and payment integrity.
9. Keep the validated candidate outside active coordinator state and localStorage.
10. If the current ledger is unsaved, tell the user that it will be replaced only on successful commit and offer JSON export first.
11. Request explicit confirmation before replacing existing records. If replacing protected startup data, state that the original stored value will be replaced only if the candidate write succeeds. Disclose the existing missing-override default if it applies.
12. If confirmation is cancelled, make no storage call, leave active and stored data unchanged, and retain `originalFile`.
13. Ask the coordinator to persist the candidate directly to `fundflox.pilot.ledger.v1`.
14. If `setItem` throws, leave active coordinator and React state unchanged; leave the stored value unchanged; preserve protected localStorage raw data, retain the validated candidate separately, and retain `originalFile`.
15. Only after `setItem` returns, activate the candidate at a newly allocated revision and set `persistedRevision` equal to it.
16. Report success only after persistence and active-state replacement have both completed; only then may the retained upload be released.

After a failed replacement write, expose an explicit retry for the pending candidate. Retry must reread the storage key, compare with the known raw baseline, and refuse with `stale` on mismatch; it must not overwrite blindly. If the baseline still matches and the write succeeds, then activate the candidate and clear protected raw state. If the candidate is not retained (for example after reload), require the user to select it again and repeat validation/confirmation.

Pseudoflow:

```text
File
  -> retain originalFile / original byte sequence
  -> strict UTF-8 decode into separate parseText
  -> parseText -> JSON.parse
  -> version classification
  -> unknown-property scan
  -> validateLedgerData (known v1 only)
  -> confirmation
  -> coordinator.replace(candidate)
  -> setItem succeeds
  -> coordinator activates candidate
  -> React render snapshot updates
```

On decode, parse, compatibility, or validation failure:

- preserve the active ledger
- retain the original uploaded `File`/bytes and offer byte-exact export
- retain decoded text only as a parse result; never use it to reconstruct the uploaded file
- make no storage call
- allow retry with the retained file; selecting a different file requires explicit discard/replace confirmation

On confirmation cancellation:

- preserve the active ledger
- retain the original uploaded `File`/bytes until successful restore or explicit discard
- report that restore was cancelled
- do not write storage

On storage failure:

- preserve the active ledger
- keep the original stored value unchanged
- for an existing active ledger, keep its latest revision active and unsaved;
- for corrupted/unfamiliar startup data, remain protected and retain its raw value;
- for a startup read failure, remain unavailable until a successful read reclassifies storage;
- retain the uploaded original bytes and pending candidate for retry/export;
- do not report success
- offer JSON export of the active ledger, or exact raw export if no active ledger exists
- continue blocking ordinary writes when startup data was protected
- for replacement/recovery, retain the candidate separately for retry; do not activate it

Do not silently migrate or normalize a backup into another ledger version. The two approved v1 compatibility behaviors (missing `operatingDayOverrides` and explicitly `null` `operatingDayOverrides`) both become `{}` and must be disclosed in replacement confirmation when either applies. Unknown properties are detected before validation/projection and cause protected compatibility review; they are not discarded.

The existing missing/explicit-null `operatingDayOverrides` defaults may apply only through the approved v1 compatibility preflight/`validateLedgerData` flow and must remain the only reviewed v1 compatibility exceptions. Do not add any other fallback, coercion, or normalisation.

For corrupted, unsupported, or unfamiliar stored data, raw export is a separate recovery operation and must work even when JSON parsing or ledger validation fails. It must not depend on a successfully constructed `LedgerData`.

### 4.7 JSON export

`exportBackup` must serialize the current in-memory ledger:

- not only the last successfully persisted ledger
- including unsaved changes
- in the existing version-1 shape

It must preserve all integer kobo values.

The export must not rely on a storage read.

The UI may state “Backup downloaded” only after browser download initiation is accepted. Browser download completion cannot be observed reliably.

### 4.8 CSV export consistency

CSV export must continue to reflect:

- sale total
- sale payment total
- customer outstanding balance
- expense total
- expense payment total
- unpaid expense balance
- set-aside amount

CSV formatting is presentation-only.

Set-asides must remain planning-only and show as planning rather than expense or payment.

CSV export must use the same in-memory ledger used by JSON export, including unsaved changes.

### 4.9 Multi-tab single-writer policy

**Policy:** at most one FundFlox tab may edit and persist the ledger at a time.

#### Coordination mechanism

- On a secure context with `navigator.locks`, call `navigator.locks.request(lockName, { mode: "exclusive", ifAvailable: true }, callback)` using the exact repository-inspected name `fundflox:pilot:fundflox.pilot.ledger.v1`. Stage 1 must verify that both application versions preserve this name; the specification does not authorize inventing a second name.
- Do not pass `signal` in the same `navigator.locks.request` options as `ifAvailable: true`. This option combination is incompatible and caused a FundFlox runtime failure.
- Pending-request cancellation must be implemented without using `signal` on an `ifAvailable: true` request. Controlled teardown may invalidate or stale the pending generation and abandon the request through the existing generation/lease lifecycle instead of attaching an incompatible Web Lock signal.
- Request the lock before enabling editing and before the writable startup read. The callback receives either a lock or `null`. A `null` lock means another context owns it: enter read-only mode without waiting in an apparently editable state.
- When a lock is granted, the callback must return a dedicated holding promise that remains pending for the writer tab's editing lifetime. This is what keeps the lock held. Resolve that holding promise during controlled teardown; the callback then completes and the browser releases the lock.
- When an acquired lock is granted, do not abort it. Release an acquired lock only by resolving its dedicated holding promise.
- On browser-context termination, the user agent releases locks associated with that context as its execution environment is discarded. Do not rely on `beforeunload`, `unload`, or another teardown callback running; the explicit holding-promise resolution is for controlled application teardown, not a prerequisite for browser cleanup.
- If another tab owns the lock, load at most a read-only view and display “Read-only — another tab is editing.” Offer “Retry editing”; on retry, acquire the lock first, then reread and reclassify the current stored value before enabling writes.
- If the Web Locks API is unavailable (including insecure contexts or unsupported browsers), fail closed to read-only mode. Do not substitute localStorage-based lock keys or claim that storage events provide mutual exclusion.
- If lock acquisition fails for a reason other than “not available,” surface the error and stay read-only; do not silently enable editing.

#### React lifecycle and Strict Mode

- Construct exactly one coordinator per mounted application runtime, outside effect setup/cleanup repetition (for example, a stable lazy ref or a small runtime owner). Do not construct a second coordinator during a Strict Mode effect replay.
- Keep lock acquisition in a lease manager that tracks request generation, the acquired holding-promise resolver, and an idempotent release state. A stale/cleaned-up acquisition callback must not publish writer ownership to the coordinator.
- On controlled teardown, invalidate any still-pending generation and resolve the holding promise only if a lock has already been granted. Do not use `AbortController.signal` with `ifAvailable: true`.
- React Strict Mode may perform development-only setup → cleanup → setup. The runtime/lease manager must make this replay safe: cancel pending teardown when setup immediately resumes, avoid duplicate lock requests or coordinators, and ensure the active setup either retains or reacquires the lock before exposing editing. If release has already begun, remain read-only until a fresh `ifAvailable` request succeeds; never assume ownership.
- Unsubscribe coordinator listeners during effect cleanup. Effects subscribe/render snapshots only; they do not initialize or write a second ledger.

#### Stale detection and storage events

- Capture the `Storage` object used for this ledger after successful access. Handle a browser `storage` event only when `event.storageArea` is that same object and either `event.key === STORAGE_KEY` or `event.key === null`. Ignore events from other storage areas and unrelated keys.
- `event.key === null` represents a same-area `localStorage.clear()` operation. Treat it as an external ledger modification exactly like a change to the ledger key: mark stale, block all writes, and preserve the current in-memory ledger and any unsaved changes. Do not silently reload or replace local state.
- For any relevant ledger-key event or clear event, mark the tab stale and block all commits/retries, even if `event.newValue` happens to equal the known baseline. The notification itself requires a fresh explicit recovery/reload decision.
- Before every coordinator commit/retry, also compare the current stored raw string with the known-storage baseline. A mismatch or read failure blocks the write.
- If a stale tab has unsaved changes, preserve its in-memory ledger, show a conflict warning, and offer export. Do not auto-merge, reload over it, or save over the newer value.
- If a stale tab has no unsaved changes, still block writes and require an explicit reload/reacquire. After reacquiring the writer lock, reread and classify storage before allowing edits.
- A change notification while the tab owns the Web Lock indicates a non-cooperating writer, manual developer-tools change, or older app version. Treat it as stale; do not assume the lock proves the value unchanged.
- A second tab that never held the lock remains read-only. Once the writer tab closes/releases the lock, the other tab can retry; successful acquisition must be followed by a fresh read.
- After a clear event, require an explicit safe recovery/reload decision. A fresh read may confirm the ledger key is missing, but do not silently replace the preserved in-memory ledger; expose recovery options and require confirmation before any replacement.

#### Why this is the smallest reliable pilot policy

The Web Locks API provides exclusive coordination among cooperating same-origin tabs/workers. A storage event is only an asynchronous notification and is not an atomic compare-and-swap. A “read current value, then setItem” stale check is useful defense-in-depth but has a race between the read and write; it is not a lock or transaction.

This design prevents lost updates between participating FundFlox tabs in browsers that provide Web Locks. Unsupported browsers are read-only rather than exposed to known whole-ledger overwrite risk. It does not protect against older/non-cooperating app builds, developer tools, browser extensions, storage clearing, other origins, or separate devices. There is no cross-device synchronization.

Do not add a distributed lease service, localStorage lock protocol, heartbeat, automatic merge, or retry queue in FF-M1.

## 5. Financial record integrity and deletion

### 5.1 Sale and expense deletion

FF-M1 will:

- remove the delete control for sales
- remove the delete control for expenses
- remove or guard `removeTransaction("sale", ...)`
- remove or guard `removeTransaction("expense", ...)`
- preserve all attached payments
- preserve all existing sale and expense records

There must be no partial cancellation or void model in this milestone.

There must be no UI action that removes a sale or expense from the ledger state.

### 5.2 Record Sale settlement and outstanding balances

The Record Sale settlement choices are exactly:

- Cash
- Transfer
- POS
- Others
- On Credit

Cash, Transfer, POS, and Others are actual payment channels. On Credit is a settlement choice, not a payment channel, and must not be stored as a payment method.

For a new sale:

- Selecting Cash, Transfer, POS, or Others initially sets Amount paid to the full sale amount.
- The user may change Amount paid to a positive amount below the sale total to record a partial payment. The unpaid remainder is outstanding.
- Cash, Transfer, POS, and Others require Amount paid to be greater than zero. Zero is not a valid amount for an actual payment channel.
- If no money is received, the user must select On Credit; no zero-value payment record may be created.
- Selecting On Credit sets Amount paid to zero and creates no payment record.
- A positive amount is invalid while On Credit is selected.
- Switching between actual payment channels preserves a manually entered Amount paid when appropriate; changing the channel must not silently reset that amount.
- The system must retain enough explicit settlement intent to distinguish full payment, partial payment, and intentional credit. It must not infer intentional credit merely from a zero payment total.

For new sales, full payment means valid recorded payments equal the original sale total; partial payment means valid recorded payments are greater than zero and below the total; intentional credit means the user explicitly selected On Credit and no payment was recorded. Existing v1 sales with no payment entries are subject to the separate Unverified historical balance rule in §6.2.

Original sale totals are immutable. Each actual receipt is a separate appended payment against its original sale; the existing sale is never rewritten to make its total equal the amount received. Payment amounts must be positive, cannot exceed the remaining balance, and payment dates cannot precede the sale date. All amount and balance arithmetic uses exact integer kobo.

For reporting, outstanding balance is the original sale total minus valid payments dated on or before the selected reporting date. Retain the original sale and every payment after full or partial settlement. No action may delete, hide, or write off debt without recording an actual payment.

### 5.3 Clear owed bill

Retain the **Clear owed bill** action for a sale with an outstanding balance. It records money actually received; it is not an administrative debt dismissal. Before recording, the action must:

1. Ask the user to confirm that the customer has actually paid, with wording that explicitly says this records money received.
2. Let the user enter the amount received.
3. Require one actual payment channel: Cash, Transfer, POS, or Others.
4. Validate that the amount is positive and no greater than the remaining balance, and that the payment date is not before the original sale date.
5. Append a new payment entry against the original sale and calculate the new outstanding balance automatically.

Support partial settlement. Paying the full remaining balance makes the outstanding balance zero. Preserve the sale total and all prior payments. If the user cancels, make no financial-data or storage change. Never create an artificial cash-received figure or silently delete a debt.

### 5.4 Customer identity and future Debt page

For the pilot, customer identity is limited to an optional customer name, trimmed when entered and stored as a snapshot on the sale. An absent name represents an unidentified customer. Do not add a customer registry, customer accounts, or CRM.

A dedicated Debt page is a planned future feature and is not part of the immediate implementation milestone. When separately approved, it should provide:

- customer outstanding balances, including unidentified-customer balances
- original sale amounts and remaining balances
- payment and partial-settlement history
- sale and payment dates
- outstanding-debt summaries and useful filters
- clear visibility into fully settled and partially settled records

The current dashboard may show basic outstanding-balance summaries. Do not build the dedicated Debt page as part of this milestone.

### 5.5 Allocation effect

Set-asides are planning records, not completed sales or expenses.

For FF-M1:

- allocation deletion may remain available only if explicitly confirmed
- the allocation delete action must not remove any sale or expense
- the allocation delete action must not remove payments
- the allocation delete action must not alter a sale or expense balance

If direct allocation deletion is retained, it must use a separate explicit action and copy rather than being combined with financial sale/expense deletion.

The recommended implementation is to remove the delete control for all activity records and reintroduce allocation removal later as a separate planning action. This is safer and keeps FF-M1 focused on traceability.

### 5.6 Existing draft behavior

The current dashboard has no explicit draft record model.

Closing an entry dialog must only discard an unsubmitted form and must not affect persisted records.

The milestone must not add a hidden draft or cancellation concept to the pilot ledger.

## 6. Version-1 compatibility

The storage key remains:

```text
fundflox.pilot.ledger.v1
```

The FF-M1 implementation must:

- accept valid existing ledger objects at that key
- preserve the existing JSON field names
- preserve integer kobo values
- preserve payment arrays
- preserve operating-day overrides
- retain the two approved missing/null override compatibility behaviors
- retain existing acceptance of empty descriptive strings where the current validator only requires `typeof value === "string"`
- retain existing payment-ID uniqueness behavior; do not make a legacy duplicate payment ID block loading or restore
- reject unsupported `version` values
- not create a migration table or archive table
- not rename fields
- not convert kobo to naira
- not modify historical values during validation

Existing data written before FF-M1 must remain readable.

No automatic localStorage schema migration is introduced. v1 remains the read-compatible source until the owner explicitly confirms a controlled v2 migration approved by Stage 0.

### 6.1 Verified compatibility fixture requirements

The fixture must be based on the actual existing [tests/pilot/ledger.test.ts](/d:/For%20Ubuntu/topk-james/fundflow/tests/pilot/ledger.test.ts) populated `sampleLedger`, the `LedgerData`/record interfaces in [lib/pilot/ledger.ts](/d:/For%20Ubuntu/topk-james/fundflow/lib/pilot/ledger.ts), and the actual `saveEntry` / `savePayment` construction paths in [app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:240).

It must include:

- version `1`
- business name, daily goal, configured weekdays, and overrides
- a sale with a partial payment
- an expense with a later payment
- an allocation
- actual field names and integer-kobo units
- date strings and payment method values used by the current UI
- the existing generated-style IDs

The existing test fixture itself has non-empty descriptions and distinct IDs, so supplement it with explicit compatibility cases derived from the approved validator behavior:

- blank or whitespace descriptive values remain loadable because the current validator accepts strings without checking trimmed length;
- duplicate payment IDs remain loadable because the current validator does not impose payment ID uniqueness;
- a fixture with `operatingDayOverrides` omitted remains accepted and is represented as `{}` by the existing validator;
- a separate fixture with `operatingDayOverrides: null` remains accepted and is represented as `{}`;
- any other present malformed `operatingDayOverrides` value remains subject to the approved validation contract and must be rejected rather than coerced;
- duplicate top-level IDs remain invalid because the current validator already rejects them.

These are not newly invented “valid” fixture shapes; they pin the existing validator's actual behavior. Do not claim compatibility based only on `createEmptyLedger()`.

The existing validator returns a projection of recognized fields and supplies `{}` for a missing override map. For FF-M1, the compatibility preflight/validation path must also classify explicit `null` as the approved v1 compatibility case and produce `{}`. It must pre-scan and stop on unknown properties before that projection can discard them. Do not introduce any additional compatibility rule, field/value normalization, silent version conversion, or unknown-property loss.

### 6.2 Legacy v1 sale-payment classification and migration safety

Existing v1 sales with no payment entries are **Unverified historical balances** until the business owner reviews them. Show them separately from confirmed outstanding and settled balances; do not count them as confirmed debt or confirmed paid sales. Do not infer historical payment intent from a payment method or any other field that was not actually stored. Do not create retrospective payment entries or cash-received figures to make an old sale appear settled.

Preserve existing sale totals and payment history exactly during compatibility handling or migration. Unknown properties at any recognized object level must continue to trigger compatibility review before validation can project known fields; never silently discard them. Migration/replacement must remain atomic: validate the complete new candidate, persist it successfully, and only then activate it. If validation or persistence fails, retain the original data and recovery/export options and do not activate the candidate.

The existing no-automatic-localStorage-schema-migration and protected-unknown-property requirements remain in force. Customer-name snapshots and the persistent owner-review status are defined only by the proposed v2 architecture in §6.3; neither may be smuggled in as an unrecognized v1 property.

### 6.3 Proposed v2 architecture decision

This section is an architecture decision for Stage 0, not an implementation authorisation. A controlled v1-to-v2 migration is required by the new settlement, customer-name, and historical-review fields rather than silently extending v1.

#### Complete v2 schema

The v2 ledger identifies itself as `version: 2` and preserves every existing v1 root field and record field.

```text
LedgerDataV2
  version: 2
  businessName: string
  dailySalesGoalKobo: safe non-negative integer
  operatingWeekdays: unique integers 0..6
  operatingDayOverrides: { [strict YYYY-MM-DD]: boolean }
  sales: LedgerSaleV2[]
  expenses: LedgerExpense[]               // same exact v1 shape
  allocations: LedgerAllocation[]         // same exact v1 shape

LedgerSaleV2 (all existing LedgerSale fields plus)
  id: string
  date: YYYY-MM-DD
  description: string
  category: string
  totalKobo: safe non-negative integer
  payments: LedgerPayment[]               // append-only actual receipts
  customerName?: string                   // trimmed snapshot; absent means unidentified
  settlement: SettlementV2
  historicalReviewStatus?: "unverified" | "owner-reviewed"

SettlementV2
  { kind: "full-payment" }
  | { kind: "partial-payment" }
  | { kind: "on-credit" }
  | { kind: "zero-total" }
  | { kind: "historical-with-payments" }
  | { kind: "historical-unverified" }
  | { kind: "historical-zero-total" }

For v2 sales:
  full-payment:
    totalKobo > 0;
    valid positive payments sum exactly to totalKobo;
    no historical-only metadata is permitted
  partial-payment:
    totalKobo > 0;
    valid positive payments sum to more than zero but less than totalKobo;
    no historical-only metadata is permitted
  on-credit:
    totalKobo > 0;
    payments is empty;
    no payment record or positive amount is created
  zero-total:
    only newly created v2 sale with totalKobo = 0;
    payments is empty;
    no actual payment channel or On Credit classification is used
  historical-with-payments:
    migration metadata only;
    source is a valid v1 sale with existing payment entries;
    historical records are preserved exactly;
    this variant does not infer that the sale was paid or remains unpaid
  historical-unverified:
    migration metadata only;
    source is a positive-total valid v1 sale with no payment entries;
    historicalReviewStatus is exactly "unverified" or "owner-reviewed";
    this variant remains Unverified when status is "unverified"
  historical-zero-total:
    migration metadata only;
    source is a valid v1 sale with totalKobo = 0;
    payments is empty and the value remains zero;
    no payment or owner review is invented

LedgerPayment remains
  id, date, amountKobo, method
  method: "cash" | "transfer" | "pos" | "other"

HistoricalReviewV2
  settlement.kind === "historical-unverified"
    historicalReviewStatus: "unverified" | "owner-reviewed"  // required

  historicalReviewStatus is forbidden for full-payment, partial-payment,
  on-credit, zero-total, historical-with-payments, and historical-zero-total.
  It is required for historical-unverified and has no other valid value.

  historicalReviewStatus is optional in v1-derived data; migration creates
  "unverified". It is persisted only for historical-unverified sales.
  "owner-reviewed" means the owner has reviewed the historical balance.
  It does not create or imply a payment, settlement, amount received,
  or write-off. It remains outstanding until actual positive payments cover it.
```

Unknown properties remain forbidden unless a future schema explicitly adds them. `customerName` is absent rather than an empty string when no name was entered; if entered, it is trimmed and preserved as a snapshot. Settlement intent is never represented by a zero payment.

#### Migration and preservation

For a valid, unknown-property-free v1 ledger:

- preserve `businessName`, `dailySalesGoalKobo`, `operatingWeekdays`, `operatingDayOverrides`, expenses, allocations, sale totals, sale fields, payment arrays, payment IDs, dates, values, and methods exactly;
- copy each v1 expense and allocation unchanged;
- copy each v1 sale with a new v2-only `settlement` value and optional snapshot field:
  - `totalKobo === 0`: `historical-zero-total`, preserving the zero and creating no payment;
  - `totalKobo > 0` and at least one payment: `historical-with-payments`;
  - `totalKobo > 0` and no payments: `historical-unverified` with `historicalReviewStatus: "unverified"`;
- if a v1 sale already contains an unknown future property, stop in compatibility review instead of migrating it;
- do not rename fields, round kobo, infer paid or credit status, create payments, or alter sale totals.

V1 positive-total sales with no payments remain **Unverified historical balances** after migration. The v2 UI shows them separately and does not count them as confirmed paid or confirmed credit. Valid historical v1 zero-total sales remain zero-total records: no payment is invented and no balance is implied.

The owner may persist `owner-reviewed` only for a `historical-unverified` sale. It means the owner inspected that historical record. It does not imply that:

- a payment was received;
- the customer definitely owes the amount;
- the sale was paid;
- the balance was written off.

`owner-reviewed` changes only the persisted review status. It changes no sale total, payment array, settlement classification, or outstanding calculation. Confirming an actual historical debt would require a separate future action and is outside this milestone; it must not be inferred from owner review.

#### Zero-total rule

For a **newly created v2 sale**:

- `totalKobo === 0` is valid;
- the sale receives settlement `zero-total`;
- no payment record is created;
- actual payment channels and positive-payment entry are not offered;
- On Credit is not used merely to represent a zero-total sale.

For a **v1 sale**:

- a valid historical zero-total sale is migrated unchanged as `historical-zero-total`;
- no payment is created or status inferred;
- owner review is not available for `historical-zero-total` unless a future schema explicitly defines it.

Full-payment settlement remains defined only for positive totals: valid positive payments sum exactly to `totalKobo`. Partial settlement remains positive payments below a positive total. The existing non-negative `totalKobo` validation remains valid for both v1 and v2.

#### Storage-key strategy and Web Locks

The evaluated pilot policy is to continue using `fundflox.pilot.ledger.v1` as the single active ledger key across v1 and v2. Its name identifies the legacy pilot origin, not a rule that only v1 JSON may be stored. This avoids creating a second key that the existing Web Lock owner, stale-baseline checks, storage-event listener, and backup restore would have to coordinate; it also preserves a single source of truth and avoids split-brain ledgers.

This policy requires:

- startup classification by JSON `version`, not by key name;
- v1 remains readable and exportable until the migration is explicitly confirmed;
- v2 activation replaces the same key only after persistence succeeds;
- if compatibility or concurrent-write protections make migration unsafe, the key remains v1 and migration remains unapplied;
- do not introduce a second live ledger key or a parallel v1/v2 write path.

Using a new key was rejected as the default because it would require separate baseline/version coordination and could leave two active ledgers with conflicting user edits.

#### Confirmation and atomic migration

The owner must explicitly confirm the migration. Confirmation copy must state that v1 records, payments, settings, allocations, and expenses will be preserved and that v1 sales without payments will remain Unverified rather than becoming paid or credit.

Before the same-key replacement:

1. prepare a downloadable JSON v1 backup from the exact validated v1 raw localStorage string;
2. use the approved lossless export encoding for the raw string;
3. require the download to complete as a user-confirmed browser save action;
4. require the owner to re-select the downloaded backup for verification;
5. strictly decode and validate that file, preserve its original bytes, and compare a SHA-256 or equivalent cryptographic digest of the exact exported bytes against the digest of the bytes exported by the app;
6. compare the decoded v1 JSON text with the exact raw v1 localStorage string under the approved surrogate rules;
7. continue migration only when file verification succeeds.

Migration must not proceed if verification is unavailable, the file cannot be read, the digest mismatches, or the owner cancels. If verification succeeds, the app may retain the verified download metadata and file separately from React memory. React-memory-only retention is not durable backup.

After successful migration, the downloaded backup is an external recovery artifact retained by the owner. The app must not claim that a browser download remains accessible or stored automatically after browser closure/reload. React memory and browser download storage are not a recovery guarantee.

If recovery or downgrade is needed after browser closure/reload:

1. the owner must re-select the retained external v1 backup file;
2. the app must preserve the selected file and its bytes independently from decoded text;
3. the app must strictly decode and validate the re-selected file;
4. the app must compare it against the approved digest/decoded-text verification rules before offering recovery or downgrade;
5. if the file is unavailable, unreadable, mismatched, or fails validation, the app must say that the backup is unavailable or unverified and must not proceed with v1 recovery or downgrade.

An IndexedDB copy may be an additional convenience cache only. It is not the owner-verified external backup, is not guaranteed across browser profiles or data clearing, and must not silently replace or validate the external file requirement.

Migration requires the exclusive writer lock and the same baseline/stale rules as ordinary commits:

1. acquire the writer lock and reread the exact stored raw value;
2. confirm it matches the known v1 baseline;
3. parse and validate v1 with unknown-property preflight;
4. build a complete v2 candidate in memory only;
5. run the complete v2 validator, including settlement/payment invariants and historical-review rules;
6. persist the candidate through one synchronous `setItem`;
7. activate v2 and publish Saved only after `setItem` returns successfully.

No partial write or in-memory activation may occur between these steps. A validation, write, stale, or lock failure leaves the original v1 value unchanged and exportable. The failed v2 candidate may remain as a separate retryable candidate only; it is never activated. Retry rechecks storage and the baseline before retrying.

#### Failure recovery and compatibility

- If write fails, v1 remains active and stored; the UI reports unsaved or migration-failed, not saved;
- if a later external change appears, migration is stale and blocked rather than overwritten;
- if persistence succeeds but the UI cannot activate it, the persisted v2 value remains the authoritative stored candidate and recovery must classify it before editing;
- no destructive `removeItem`, backup deletion, or silent reset is permitted;
- preserve the exact v1 raw text and a v1 backup export until explicit owner replacement/discard after successful v2 persistence.

JSON export/backup can contain v1 or v2:

- v1 restore follows existing strict v1 validation and unknown-property review;
- v2 restore follows v2 validation and may activate v2 only after confirmation and persistence;
- imports of v1 never migrate automatically; migration remains the separate explicit action;
- uploaded backup bytes remain independently retained, and byte-exact export rules in §4.6 are unchanged;
- localStorage JavaScript-string export rules remain unchanged and separate from uploaded-file bytes.

### 6.4 New-installation and unmigrated-v1 lifecycle

#### New installations

A new installation starts in v2, not v1. It has no existing ledger key and receives an empty v2 ledger in memory only; startup performs no write. The first successful user mutation persists v2. No v1 migration record or historical-sale migration metadata is created because no v1 ledger exists.

#### Existing v1 ledgers

An existing valid v1 ledger remains usable after Stage 1 before migration:

- v1 startup classification remains accepted;
- normal v1 mutations remain available only while the tab owns the existing writer lock;
- v1 sales, expenses, allocations, settings, and payments remain readable and exportable;
- v1 JSON export remains available as a known-compatible backup;
- no v1-to-v2 field, settlement, customer snapshot, or review field is silently added.

The owner explicitly initiates migration from v1 status/recovery UI. Migration is not an export-only action and is not triggered by startup, backup restore, a sale mutation, or a normal v1 save.

Cancellation before the verified backup or before migration confirmation leaves the v1 ledger active and unchanged. Cancellation after backup verification but before replacement also leaves v1 unchanged; it does not invalidate or delete the downloaded backup. Migration failure, stale storage, lock contention, validation failure, or write failure leaves v1 active/stored and exported; no candidate is activated.

If migration is postponed or fails, v1 is the continuing active schema. It remains readable and exportable until the owner later confirms migration. The app must not treat postponement or failure as evidence of a successful v2 migration.

After browser closure/reload, the app has no automatic access to the downloaded v1 backup. Recovery or downgrade requires the owner to re-select the external file and successfully verify it; missing or failed verification leaves v2 migration/recovery operations unavailable.

Stage 1 must contain one version-aware validator and coordinator boundary supporting both v1 and v2 ledgers. It must not force v1 startup data through v2 or force v2 startup data through v1. Both schemas must be accepted where appropriate, with v1 conversion occurring only through the confirmed migration operation.

### 6.5 Older application tabs and rollback compatibility

Older application tabs may have no v2 parser or unknown-property allow-list. The expected behavior after migration is:

- an older tab must reclassify v2 through its startup or storage-event path as unsupported or unfamiliar data;
- it must become read-only and must not attempt to project v2 fields into v1;
- it must not call `setItem`, clear the ledger key, restore an empty v1 ledger, or rewrite v2 into v1;
- storage-event and stale-baseline checks must block ordinary older-tab writes;
- the older tab may export the v2 raw data or preserve its original raw value for later compatible review.

Both application versions must use the same actual exclusive Web Lock name. Repository inspection identified the current construction:

```text
PILOT_LOCK_NAME = `fundflox:pilot:${PILOT_LEDGER_STORAGE_KEY}`
PILOT_LEDGER_STORAGE_KEY = "fundflox.pilot.ledger.v1"
effective current name = "fundflox:pilot:fundflox.pilot.ledger.v1"
```

This is a repository-inspection finding, not browser or cross-version verification. Stage 1 must verify this exact name in source and test/browser behavior showing both versions contend for the same exclusive lock. The specification must not invent a replacement lock name. Older or future implementations that change or omit this name are incompatible and must fail closed rather than race.

Rollback after successful v2 migration is never automatic. Reverting application code does not make v2 data usable by v1 code. A downgrade is an explicit operation that:

1. exports and verifies the complete v2 data;
2. validates a lossless v1 projection candidate;
3. reports any information that cannot be represented in v1;
4. requires separate owner confirmation;
5. acquires the same writer lock and passes stale-baseline checks;
6. persists v1 atomically only after all validation succeeds;
7. preserves the v2 backup for recovery and never deletes it automatically.

## 7. Exact files and functions affected

### 7.0 Implementation phases and ledger-mutation convergence

Implementation, if separately approved, must proceed only in the following ordered stages. Stage 0 makes no code or test changes. Each implementation stage requires separate approval after the preceding stage.

1. **Stage 0 — Architecture decision:** finalize the v2 schema, migration policy, key strategy, unknown-property compatibility, backup rules, and single-writer recovery rules.
2. **Stage 1 — Migration and data-integrity foundation:** implement v1/v2 fixtures and validators, migration tests, atomic persistence, stale/incompatible concurrent-write protection, failure recovery, and backup v1/v2 compatibility.
3. **Stage 2 — Sale settlement:** implement Record Sale settlement choices, full-payment defaults, partial payments, explicit On Credit, and optional customer-name snapshots.
4. **Stage 3 — Clear owed bill:** implement confirmed append-only actual-payment recording, partial and full settlement, and cancellation safety.
5. **Stage 4 — Reporting:** update dashboard summaries and CSV reporting for full, partial, credit, and Unverified historical balances.

The Stage 1 implementation inventory must identify every ledger read, mutation, and persistence path in `app/page.tsx`, the pilot ledger modules, effects, handlers, backup/recovery flows, and tests. It must confirm the baseline `git status` and preserve all pre-existing modified and untracked files.

The inventory is a prerequisite for implementing and verifying coordinator convergence; do not assume the listed examples are exhaustive. Identify every direct and indirect ledger mutation, state-update, and persistence pathway in the existing code. The coordinator implementation phase is not complete unless the inventory proves that every pathway reaches the coordinator or an approved coordinator recovery operation:

- startup read/classification and no-write initialization;
- `savePayment`;
- `saveEntry` for sales, expenses, and allocations;
- `updateSettings`;
- `toggleSelectedOpenDay`;
- every allocation mutation/action;
- backup import/restore;
- corrupt/compatibility/unsupported-data recovery restore;
- explicit start-fresh replacement;
- `removeTransaction`, if any guarded allocation removal is retained;
- any existing effect, render closure, or state reducer that can change ledger state or call ledger `setItem`.

At completion, remove every competing mechanism found by the inventory, including ordinary React persistence effects, direct ledger `setItem` calls outside the coordinator, direct in-memory activation before successful persistence, duplicate ledger reducers/coordinators, and duplicate mutator-owned ledger state. Verify that only the coordinator persists the ledger. This requirement does not extend FF-M1 to unrelated theme storage or WorkSphere state.

### 7.1 Primary ledger file

[lib/pilot/ledger.ts](/d:/For%20Ubuntu/topk-james/fundflow/lib/pilot/ledger.ts)

Expected modifications:

- `validateLedgerData`
- `validateSale`
- `validateExpense`
- `validateAllocation`
- `validatePayment`
- `validatePaymentTotal`
- helpers for:
  - existing top-level identifier uniqueness
  - safe kobo validation
  - date validation

Do not add stricter descriptive-string validation or global historical payment-ID uniqueness to `validateLedgerData`.

No financial summary calculation should be moved or duplicated.

### 7.2 Dashboard file

[app/page.tsx](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx)

Expected modifications:

- `savePayment` and `saveEntry` creation paths must request IDs from the coordinator-controlled allocator; generation and collision checks use the coordinator's latest ledger, not React state
- keep WorkSphere message ID generation on its existing path and outside the pilot-ledger allocator
- startup read flow near [lines 129–149](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:129)
- theme persistence remains separate near [lines 151–161](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:151)
- ledger persistence effect near [lines 163–172](/d:/For%20Ubuntu/topk-james/fundflow/app/page.tsx:163)
- `exportBackup`
- `exportCsv`
- `importBackup`
- `removeTransaction`
- `TransactionRow`
- persisted/unpersisted notice rendering
- startup and recovery presentation
- raw corrupted-data export
- explicit start-fresh replacement path with persist-before-activation

The implementation should avoid a broad page-level rewrite.

### 7.3 Recommended extracted module

`lib/pilot/storage.ts`

Recommended responsibilities:

- storage-interface access
- JSON parse and validation sequencing
- version and unknown-property compatibility preflight
- result types distinguishing missing, valid v1, corrupted, compatibility-review, unsupported-version, and initially unavailable reads
- raw-value preservation for corrupted reads
- typed read result and explicit errors
- no React dependencies
- no business calculations

This module should not duplicate `validateLedgerData`.

The coordinator, not React or an effect, is the sole caller of the adapter's ledger `setItem` operation. It owns revision updates, baseline/staleness checks, retry, and restore replacement.

The adapter exposes only `getItem` and `setItem`. It must not expose `removeItem`.

The storage module must distinguish:

- missing key (`getItem` returns `null`)
- valid stored ledger
- corrupted present value (retain exact raw text and validation/parse error)
- storage unavailable (`getItem` throws; the stored value is unknown)

It must provide no implicit default write and no destructive clear operation.

### 7.4 Tests

Existing tests:

- [tests/pilot/ledger.test.ts](/d:/For%20Ubuntu/topk-james/fundflow/tests/pilot/ledger.test.ts)
- [tests/pilot/worksphere.test.ts](/d:/For%20Ubuntu/topk-james/fundflow/tests/pilot/worksphere.test.ts)

New or amended coverage may include:

- `tests/pilot/storage.test.ts`
- `tests/pilot/ledgerCoordinator.test.ts`
- ledger validation cases in `tests/pilot/ledger.test.ts`
- page behavior through browser-level testing or manual verification

No new runtime dependency is required.

### 7.5 Additional directly affected documentation

[README.md](/d:/For%20Ubuntu/topk-james/fundflow/README.md) needs only a narrow wording update if FF-M1 changes the displayed save status: describe it as saved in this browser, retain the manual JSON-backup warning, and note that editing is read-only where browser writer coordination is unavailable. Do not imply cloud durability or multi-device sync.

Keep WorkSphere's existing `newId()` behavior independent. The coordinator may use a ledger-specific candidate-ID source, but must not alter chat/message ID generation or use a stale React snapshot for collision checks.

## 8. Data-flow diagrams

### Normal ledger update

```text
User submits form
  -> coordinator.commit(mutator)
  -> read latest coordinator ledger and check writer/stale gate
  -> allocate new IDs against every ID in that latest ledger
  -> create candidate ledger immutably and validate
  -> update coordinator current ledger and increment activeRevision to r
  -> localStorage.setItem(serialized candidate)
       |
       +-- success -> persistedRevision = r
       |             finalize saved status; then publish snapshot
       |
       +-- failure -> keep candidate in memory
                     -> persistedRevision unchanged
                     -> r remains unsaved
                     -> finalize unsaved status; then publish snapshot
                     -> offer JSON export

Protected/unavailable/restoring/stale storage states or
writerAccess !== owner reject ordinary commits before setItem.
```

### Startup

```text
Acquire the exclusive Web Lock before enabling editing
  -> unavailable/contended -> writerAccess = read-only; ledger state remains distinct
  -> acquired -> writerAccess = owner; read localStorage before enabling editing
  -> getItem throws -> unavailable
  |                  preserve no assumptions; block ordinary writes
  -> key is missing (null) -> createEmptyLedger in memory
  |                         -> state = new, not Saved
  |                         -> do not persist automatically
  -> present value -> JSON.parse
                      |
                      +-- parse failure -> corrupted(rawValue, error)
                      |
                      +-- parse success -> classify version
                                            |
                                            +-- unsupported -> protected(rawValue)
                                            +-- unknown properties -> compatibility-review(rawValue)
                                            +-- known v1 -> validate ledger
                                                              |
                                                              +-- valid -> activeRevision = persistedRevision
                                                              |            -> state = saved
                                                              +-- invalid -> corrupted(rawValue, error)

Corrupted state:
  retain exact raw value -> raw export available
  block ledger mutation and normal persistence
  wait for explicit validated restore or confirmed empty replacement
```

### Atomic restoration

```text
Selected file
  -> read text
  -> JSON.parse
  -> version classification
  -> unknown-property scan
  -> validateLedgerData (known v1 only)
  -> candidate remains separate from active ledger and storage
  -> explicit confirmation
       |
       +-- cancel -> no storage call; active and stored data unchanged
       |
       +-- confirm -> coordinator.replace(candidate)
                        -> setItem(candidate)
                        |
                        +-- success -> replace active coordinator ledger
                        |             React render snapshot updates
                        |             persistedRevision = activeRevision
                        |             clear prior corrupt raw state
                        |
                        +-- failure -> preserve active coordinator/React ledger
                                    -> original stored value unchanged
                                    -> preserve corrupt raw value
                                    -> retain candidate separately for retry/export
                                    -> no success report
```

Validation failure follows a separate branch: no confirmation, no write, no active-ledger change. When startup data is corrupted, its original raw value remains exportable until a replacement write succeeds.

### Export

```text
Export button
  -> read current coordinator ledger snapshot
  -> JSON.stringify or CSV map
  -> browser download

The export is not required to read localStorage and includes unsaved changes.
```

## 9. Test matrix

### Vitest tests

The compatibility fixture must be copied from the shape already used in `tests/pilot/ledger.test.ts` and the current `LedgerData` interfaces, not generated solely by calling `createEmptyLedger()`. It should include a sale, an expense, their payments, an allocation, settings, and operating-day overrides. Add separate fixtures with `operatingDayOverrides` omitted and with `operatingDayOverrides: null`; do not use the null fixture to imply broader null compatibility.

| Area | Test |
|---|---|
| Existing compatibility | Load the existing version-1 populated fixture without changing its IDs, descriptions, categories, or integer-kobo values |
| Existing compatibility | Missing `operatingDayOverrides` remains accepted and is represented as an empty object |
| Existing compatibility | Explicit `operatingDayOverrides: null` remains accepted and is represented as an empty object |
| Existing compatibility | The missing and explicit-null override cases are tested separately |
| Existing compatibility | Every other malformed `operatingDayOverrides` value is rejected under the approved validation contract and receives no coercion or normalization |
| Existing compatibility | Accept empty/whitespace sale description or category, expense description or category, and allocation purpose because the existing validator accepts strings without a non-empty check; return values unchanged |
| Existing compatibility | Accept a version-1 ledger with duplicate payment IDs or payment/top-level ID collision if all records satisfy the pre-existing structural rules; preserve IDs and values unchanged |
| Coordinator ID source | New IDs are generated inside the coordinator-controlled mutation path, not from a render closure |
| Latest-ledger ID collision prevention | Make successive mutations before a React snapshot refresh; the later allocator checks IDs from the coordinator's latest ledger |
| Cross-category ID collision prevention | New sale, expense, allocation, or payment IDs avoid every active sale/expense/allocation/payment ID, including cross-category collisions |
| Bounded ID retries | With a deterministic source returning collisions through the retry bound, fail explicitly without changing the ledger/revision or calling `setItem` |
| Unknown stored properties | Unknown root/nested properties cause primary compatibility-review state before projection; if writer access is unavailable, show read-only as a separate access status; raw string remains unchanged and exportable |
| Unknown backup properties | Unknown root and nested properties block restore before confirmation/write; original uploaded bytes remain exportable |
| Unsupported uploaded backup | Unsupported/missing version is rejected without storage changes; original file bytes remain available for exact export |
| Backup BOM parsing | A UTF-8 BOM is handled only in parse text; original uploaded bytes, including BOM, remain unchanged |
| Invalid UTF-8 backup | Strict decoding rejects invalid byte sequences before JSON parsing; original bytes remain exportable |
| Uploaded bytes preserved on rejection | Parse, version, compatibility, and validation rejection leaves original `File`/bytes available and unchanged |
| Uploaded bytes preserved on cancel | Cancelled restore leaves active/storage data unchanged and retains the original upload |
| Uploaded bytes preserved on write failure | Failed restore keeps the original upload and pending candidate for retry/export |
| Pending upload survives rerender/navigation | In-app rerender and navigation do not lose the app-scoped original file |
| Uploaded bytes released after success | Only successful persistence and active replacement may release the retained original upload |
| Explicit uploaded-file discard | Pending original bytes are released only after the user explicitly discards them; selecting another file cannot silently replace them |
| Unsupported version | Reject missing, `0`, `2`, and string versions |
| Top-level duplicate sale IDs | Reject duplicate sales |
| Top-level duplicate expense IDs | Reject duplicate expenses |
| Top-level duplicate allocation IDs | Reject duplicate allocations |
| Cross-type duplicate IDs | Reject sale ID equal to expense ID |
| Cross-type duplicate IDs | Reject allocation ID equal to sale ID |
| Missing required sale fields | Reject missing or incorrectly typed description/category; do not reject empty strings |
| Missing required expense fields | Reject missing or incorrectly typed description/category; do not reject empty strings |
| Missing allocation fields | Reject missing or incorrectly typed purpose; do not reject empty strings |
| Missing payment fields | Reject missing ID, date, or method |
| Negative kobo | Reject negative nested monetary values |
| Fractional kobo | Reject non-integer nested monetary values |
| Unsafe kobo | Reject values above `Number.MAX_SAFE_INTEGER` |
| String kobo | Reject naira or string values restored as kobo |
| Invalid sale date | Reject impossible Gregorian date |
| Invalid expense date | Reject impossible Gregorian date |
| Invalid payment date | Reject impossible Gregorian date |
| Invalid override date | Reject an invalid operating-day override key |
| Payment before sale | Reject customer payment dated before sale |
| Payment before expense | Reject expense payment dated before expense |
| Sale payment exceed total | Reject customer payment sum greater than sale total |
| Sale settlement choices | Accept Cash, Transfer, POS, Others, and On Credit; reject On Credit as a payment method |
| Full-payment default | Selecting an actual payment channel for a new sale defaults Amount paid to the full sale amount |
| Partial sale payment | An edited positive Amount paid below the total creates one payment and leaves the exact remainder outstanding |
| Intentional credit | On Credit sets Amount paid to zero and creates no payment record |
| Credit amount validation | Reject a positive Amount paid while On Credit is selected |
| Actual-channel zero payment | Reject zero Amount paid under Cash, Transfer, POS, or Others and require On Credit when no money is received |
| Zero-value payment rejection | No zero-value payment record is created for any channel |
| Channel switching | Switching between actual channels preserves a manually entered Amount paid |
| Immutable sale total | Recording an initial or later payment never changes the original sale total |
| Outstanding calculation | Balance at a reporting date equals original sale total minus valid payments dated on or before that date |
| Historical v1 balance | A v1 sale with no payment entries is classified Unverified historical balance, not confirmed paid or credit |
| Historical intent is not inferred | A payment method or another stored field does not cause an unrecorded payment or credit classification |
| Atomic migration failure | Failed candidate validation or persistence leaves the original data and recovery/export options intact and does not activate the candidate |
| V2 schema validation | Accept only version 2 with complete v2 fields, valid settlement variants, optional trimmed customer snapshots, and the approved historical-review status |
| V1-to-v2 data preservation | Migration preserves every v1 sale, expense, allocation, setting, payment, ID, date, and kobo value exactly |
| V1 migration no payments | A v1 sale with no payments migrates to settlement `historical-unverified` with review status `unverified` |
| V1 migration with payments | A v1 sale with existing payments migrates to `historical-with-payments` without inferring paid or credit intent |
| V1 migration zero-total | A valid v1 zero-total sale migrates as `historical-zero-total` without changing the total or adding a payment |
| New v2 zero-total | A newly created zero-total sale gets settlement `zero-total`, no payment, and no actual-channel entry |
| V1 zero-total preserved | A valid v1 zero-total record remains unchanged by validation and migration |
| Full-payment zero/partial invalid | Reject full-payment settlement for a zero total or for payments that sum below or above the positive total |
| Partial-payment invalid totals | Reject partial-payment settlement for a zero total or a fully paid positive total |
| On-Credit payment invalid | Reject on-credit settlement when the sale has any payment entry |
| Zero-total payment invalid | Reject zero-total settlement when any payment entry exists |
| Historical-zero-total mismatch | Reject historical-zero-total settlement for a nonzero sale total |
| Historical-unverified invalid review | Reject historical-unverified when review status is missing or not `unverified`/`owner-reviewed` |
| Historical variants newly created | Reject historical-with-payments, historical-unverified, and historical-zero-total on newly created sales |
| Zero-total misclassification | Reject newly created zero-total sales classified as On Credit or full-payment |
| Historical owner review | Persisting `owner-reviewed` changes review status only and creates no payment or change in outstanding balance |
| Owner review financial neutrality | Owner review changes no sale total, received amount, payment array, or outstanding balance |
| Migration confirmation | Cancellation or lock/stale/baseline failure makes zero ledger writes and leaves v1 active |
| Migration write failure | The v1 raw value remains unchanged and exportable; the v2 candidate remains retryable but inactive |
| Durable v1 backup required | Migration is blocked unless the exact v1 JSON text is downloaded, re-selected, decoded, and digest-verified |
| Durable backup mismatch | Digest or decoded-text mismatch blocks migration and preserves v1 |
| Download verification survives reload | The app makes no automatic download claim after browser closure/reload; the owner re-selects and verifies the external backup before recovery |
| Migration same-key coordination | Migration and ordinary writes use the one existing ledger key and one writer lock; no parallel live key is introduced |
| New installation v2 | A missing key starts an empty v2 ledger in memory and performs no startup write |
| Unmigrated v1 lifecycle | A valid v1 ledger remains editable/exportable and is never implicitly converted |
| Migration cancellation | Cancellation leaves v1 active and storage unchanged while retaining the verified backup |
| Older tab v2 protection | A tab without v2 support sees v2 as unsupported/unfamiliar, stays read-only, and makes no write |
| Older tab stale baseline | An older tab cannot overwrite v2 during storage events or stale-baseline mismatch |
| Exact lock-name compatibility | Browser/source verification proves both versions contend on `fundflox:pilot:fundflox.pilot.ledger.v1` |
| Migration write race | Migration cannot race with an ordinary write; stale or lock-contending writes make zero conflicting writes |
| Explicit v1 downgrade | Any downgrade is validated, confirmed, and persisted atomically with a preserved v2 export |
| V1/V2 backup restore | Restore v1 or v2 through version-specific validation and confirmation; v1 never migrates silently; v2 activates only after persistence |
| Expense payment exceed total | Reject expense payment sum greater than expense amount |
| Invalid payment method | Reject unsupported payment method |
| Clear owed bill payment | Appends a valid payment against the original sale, bounded by its remaining balance and dated no earlier than the sale |
| Clear owed bill cancellation | Cancelling leaves the ledger, payment history, balance, and storage unchanged |
| Storage read success | Valid JSON returns a saved ledger result |
| Storage read missing | Missing key creates an in-memory `new` ledger with no persisted revision and performs no write |
| Storage read missing value | Empty-string key value is treated as present corrupted data, not a missing key |
| Initial storage read unavailable | Initial read throw produces `unavailable`, with no assumed ledger and no normal persistence |
| Initial-unavailable distinction | Initial `getItem` throw produces `unavailable` with no assumed ledger; after a valid startup read, a later failed `setItem` produces `unsaved`, not `unavailable` |
| Corrupt JSON | JSON parse failure retains and returns the exact raw string |
| Invalid JSON ledger | Validation failure retains and returns the exact raw string |
| Unknown properties at each object level | Root, sale, expense, allocation, and payment unknown keys are detected with a path; no projection or write occurs |
| Unknown properties preserved | Startup compatibility-review state does not rewrite, normalize, or discard unfamiliar data |
| Unknown backup preservation | Unfamiliar backup cannot replace active/stored data; exact original uploaded bytes remain available for export |
| Uploaded-file byte export | Exported bytes are byte-for-byte identical for BOM-prefixed and invalid-UTF-8 samples |
| Corrupted startup overwrite guard | Startup with corrupt raw data followed by normal rerender/startup effects performs zero ledger `setItem` calls and leaves raw storage unchanged |
| Corrupted raw export | Exported text equals the original raw storage string exactly |
| Raw export encoding edge case | Well-formed strings round-trip through BOM-less UTF-8; unpaired UTF-16 surrogates use lossless code-unit export and are not replaced |
| Raw UTF-16LE round trip | Verify a normal Unicode string, a lone high surrogate, a lone low surrogate, and a mixed valid-Unicode/unpaired-surrogate string round-trip exactly; verify no BOM and even byte length |
| Storage adapter surface | Adapter exposes `getItem` and `setItem` only; no `removeItem` |
| Corrupted-state mutation guard | Normal sale/payment/settings mutations cannot invoke ledger persistence until explicit recovery/replacement |
| Corrupted replacement success | Explicit confirmed replacement writes candidate; only on success does active state change and corrupt raw state clear |
| Corrupted replacement failure | Failed candidate write leaves active state and original corrupt raw storage unchanged; raw export remains available |
| Recovery candidate retained | Failed replacement keeps the old protected/active state and raw baseline while retaining the validated candidate for retry/export |
| New install first save | No startup write; first valid user mutation writes, then status is saved |
| Writer lock unavailable | Missing Web Locks API and a lock held by another tab both fail closed to read-only mode |
| Writer lock retry | After the owner releases the lock, retry acquires exclusive ownership and rereads/reclassifies storage before enabling edits |
| Storage event stale detection | External ledger-key change blocks further commits and preserves the local snapshot; theme-key change is ignored |
| Pre-commit stale detection | Current raw value mismatch with persisted baseline blocks write and marks stale |
| Stale read failure | Pre-commit `getItem` failure blocks write and preserves the active in-memory ledger |
| Retry baseline match | `retryLatest` writes only after a fresh read equals the known-storage baseline |
| Retry baseline mismatch | `retryLatest` detects external change, marks stale, preserves unsaved state, and makes zero `setItem` calls |
| Retry baseline read failure | `retryLatest` leaves active unsaved state intact, reports the read error, and makes zero `setItem` calls |
| Storage clear event | Same-area `StorageEvent` with `key === null` marks stale and blocks writes, even when the ledger baseline is `null` |
| Storage event relevance | Ledger-key or clear events from the captured ledger `Storage` area mark stale; unrelated keys and other storage areas are ignored |
| Coordinator snapshot ordering | Subscribers receive snapshots only after authoritative coordinator state is updated; sequential mutations do not depend on React render timing |
| No effect-based ledger writes | All ledger `setItem` calls originate from coordinator operations; rendering/subscription cannot write |
| Ledger mutation inventory complete | Startup, payment, entry, settings, open-day, allocation, restore/recovery/start-fresh, and guarded removal paths are all inventoried and covered |
| Ledger pathway inventory is complete | Before coordinator completion, the implementation identifies every direct and indirect ledger mutation, state-update, and persistence pathway; every path is accounted for |
| No competing ledger persistence remains | Search and tests confirm every competing ledger persistence mechanism is removed: no direct ledger `setItem`, direct persistence effect, duplicate reducer/coordinator, or second ledger source of truth remains |
| No extra override compatibility behavior | Only missing and explicit-null `operatingDayOverrides` default to `{}`; all other malformed values are rejected and no other compatibility rule or normalization is added |
| Strict Mode lock lifecycle | Simulated setup-cleanup-setup uses one coordinator and never publishes stale/duplicate lock ownership |
| Storage write success | Valid ledger produces a saved result |
| Storage write failure | Write throw preserves candidate and produces unsaved result |
| First-write failure on new installation | Failed first user mutation leaves the in-memory ledger `unsaved` with `persistedRevision === null`, not `unavailable` or `saved` |
| Storage write no false success | Failure never produces success status |
| Revision success then failure | Revision N succeeds; N+1 fails; persistedRevision remains N and active state stays unsaved |
| Multiple successive changes | Multiple revisions cannot let a previous successful write mark a newer revision saved |
| Retry after failure | Retrying the latest failed revision successfully sets persistedRevision to the latest active revision |
| Export latest failed revision | JSON export serializes latest active revision while persistedRevision is older |
| Restore parse failure | Existing ledger remains unchanged |
| Restore validation failure | Existing ledger remains unchanged |
| Restore confirmation cancellation | Existing ledger and storage remain unchanged |
| Restore persistence failure | Existing active/protected state and stored value remain unchanged; candidate is retained separately; report recovery failure without activating it |
| Restore persistence ordering | Assert setItem succeeds before active-ledger replacement is dispatched |
| Restore persistence success | Candidate becomes active and saved only after successful setItem |
| Corrupt restore failure | Corrupt raw string remains unchanged and exportable after invalid/cancelled/failed restore |
| Corrupt restore success | Corrupt raw string is replaced only after explicit confirmation and successful setItem |
| Restore no conversion | Unsupported version and unfamiliar properties are rejected/protected; no data is silently projected or converted |
| Multi-tab writer lock | Simulate lock success, contention, release, and retry; only the lock owner may commit |
| Web Lock hold/release semantics | Mock an acquired callback: lock remains held until its holding promise resolves; no `signal` is passed alongside `ifAvailable`; pending generation cancellation does not abort an acquired lock |
| Stale external change | External raw-value mismatch marks stale and blocks writes without discarding in-memory changes |
| Unsaved JSON export | Export uses the in-memory ledger, not `localStorage` |
| Unsaved CSV export | CSV uses the in-memory ledger, not `localStorage` |
| CSV/JSON consistency | Sale, payment, balance, expense, allocation values agree |
| Sale delete guard | Sale deletion is rejected or unavailable |
| Expense delete guard | Expense deletion is rejected or unavailable |
| Allocation behavior | Allocation behavior remains explicitly scoped and does not affect other records |
| Payment attached to sale | No sale deletion removes linked sale payments |
| Payment attached to expense | No expense deletion removes linked expense payments |

### Browser-level tests or manual verification

| Area | Verification |
|---|---|
| Real storage quota failure | Cause or simulate browser quota error and verify unsaved state |
| Private or disabled storage | Verify unavailable state |
| Corrupt storage startup | Seed malformed raw string; reload; verify it is not overwritten and normal ledger editing is blocked |
| Mandatory corrupt-startup acceptance test | Assert startup, rerender, and ordinary persistence effects perform zero `setItem` calls while corrupted data is unresolved; verify original raw value is unchanged |
| Raw corrupted export | Export raw stored text and compare exact contents |
| Explicit empty replacement | Confirm replacement; verify the original is still present before confirmation and empty ledger becomes saved only after setItem success |
| New installation status | Clear only the test profile's app key; verify UI says new/not saved before first mutation |
| File selection | Select malformed JSON and verify no replacement |
| Original upload bytes | Select BOM-prefixed and invalid-UTF-8 files; export the retained original and compare every byte with the selected file |
| Upload retained on cancellation/failure | Cancel or fail restore, then export the original upload and verify exact byte equality |
| Upload retained during navigation | Navigate within the app while a backup is pending and verify its original bytes remain exportable |
| Pending upload replacement | Select a second backup while one is pending; verify explicit discard/replace confirmation is required |
| Upload release after success | Verify retained upload is cleared only after persistence and active-ledger replacement both succeed |
| Confirmation cancel | Verify existing active and persisted ledger remain unchanged |
| Clear owed bill confirmation | Verify wording confirms money was actually received, permits amount and actual channel entry, and does not describe an administrative write-off |
| Clear owed bill partial settlement | Record less than the outstanding amount; verify a new payment is appended and the exact remainder remains |
| Clear owed bill full settlement | Record the full remainder; verify balance becomes zero and the sale and prior payments remain visible |
| On Credit form behavior | Verify amount is zero, no payment is recorded, and a positive amount cannot be submitted |
| Actual channel switching | Edit Amount paid, change Cash/Transfer/POS/Others, and verify the entered amount is preserved |
| Unverified historical balance | Seed a v1 sale with no payments; verify it is not shown as confirmed paid or confirmed credit |
| Restore success | Verify storage and UI both show the candidate |
| Restore write failure | Simulate `setItem` failure and verify active state and existing stored content are unchanged |
| Unsaved navigation | Navigate views and verify the in-memory ledger remains visible |
| Unsaved restore attempt | Cancel or fail restore and verify unsaved changes remain |
| Revision ordering | Cause a later write failure after an earlier success; verify UI remains unsaved |
| Retry after storage recovery | Restore storage access, retry, and verify only latest revision becomes saved |
| Unknown stored value | Simulate `getItem` throwing; verify unavailable, not corrupted, and normal writes blocked |
| Post-start write failure | After a valid ledger is loaded, simulate `setItem` failure; verify state remains unsaved and UI message distinguishes storage unavailability |
| Unknown/unfamiliar stored properties | Seed v1 JSON with an unrecognized property at root and nested levels; verify compatibility-review state, no write, and raw export |
| Two-tab writer lock | Open two tabs in the same profile; verify only one can edit, second is read-only, and retry after owner closes rereads before editing |
| Two-tab stale conflict | Verify external/non-cooperating change cannot be overwritten and stale unsaved content remains exportable |
| Same-area `localStorage.clear()` | Clear storage from another same-origin tab; verify `key === null` marks current tab stale, blocks writes, and preserves local changes |
| Strict Mode lifecycle | In development Strict Mode, verify simulated effect cleanup/restart does not leave the UI falsely writable/read-only or create competing coordinators |
| Download JSON | Open downloaded file and restore it successfully in an isolated browser |
| Download CSV | Confirm outstanding, paid, expense, and set-aside columns |
| Delete controls | Confirm sales and expenses cannot be deleted |
| Confirmation warning | Confirm no silent destructive action remains |
| Reload after write failure | Verify unsaved ledger is unavailable after reload and export was offered |
| Reload after successful write | Verify successful ledger persists |
| Verified v1 migration backup | Download and re-select the v1 backup; verify digest and exact text before replacement |
| Migration backup failure | Disconnect file read, mismatch digest, or cancel verification; verify v1 remains stored and active |
| Reload with unmigrated v1 | Reload and verify v1 remains readable/exportable with no implicit migration |
| Backup unavailable after closure | Close/reload after migration; verify the app does not claim or use a backup until the owner re-selects a verifiable external file |
| Re-selected backup verification | After reload, re-select a v1 backup and verify strict decoding/digest/text before recovery or downgrade |
| Re-selected backup failure | After reload, reject an unavailable, unreadable, mismatched, or invalid backup and make no recovery/downgrade operation |
| IndexedDB not sole backup | Verify any IndexedDB convenience copy is not treated as an owner-verified external backup |
| New installation v2 | Clear the test key; reload and verify an empty v2 ledger is in memory and is not written at startup |
| Older tab v2 protection | Open an older build against migrated v2; verify it is read-only and makes no ledger write |
| Migration ordinary-write race | Hold the writer lock with migration and an ordinary write; verify only the owner and baseline permit one operation |
| Explicit downgrade | Verify application downgrade is blocked or routed through explicit validated restore, never automatic |

Vitest should cover validation and the storage adapter.

Browser-level testing or a manual Chromium verification is required for:

- browser localStorage behavior
- file input
- confirmation dialogs
- download behavior
- React state retention during navigation
- real reload behavior
- Web Locks availability/contention and two-tab behavior
- storage-event and stale-snapshot behavior
- compatibility-review UI for unfamiliar stored/backup properties

No browser-test dependency is required for this milestone.

## 10. Acceptance criteria

| Requirement | Verification |
|---|---|
| Existing version-1 data loads | Vitest compatibility tests and browser reload |
| Missing `operatingDayOverrides` remains accepted | Separate Vitest fixture verifies the property is omitted and resolves to `{}` |
| Explicit null `operatingDayOverrides` remains accepted | Separate Vitest fixture verifies `null` resolves to `{}` |
| Other malformed override values are rejected | Vitest verifies arrays, strings, numbers, booleans, and nested/malformed values that do not meet the object/date/boolean contract are rejected without coercion |
| Unknown properties are not discarded | Vitest preflight tests and browser startup/restore verification |
| Unsupported versions are rejected | Vitest |
| Duplicate top-level IDs are rejected | Vitest |
| Existing top-level ID uniqueness remains enforced across sale, expense, and allocation | Vitest |
| Legacy payment ID collisions do not block version-1 load or restore | Vitest |
| IDs are generated inside the coordinator path against its latest ledger and avoid cross-category/payment IDs | Vitest |
| Bounded ID exhaustion fails without mutation or persistence | Vitest |
| Nested kobo values are safe integers | Vitest |
| Invalid dates are rejected | Vitest |
| Payments cannot precede source records | Vitest |
| Payments cannot exceed source records | Vitest |
| Record Sale distinguishes full payment, partial payment, and intentional credit | Vitest and browser verification |
| On Credit has zero paid and no payment record; positive paid is rejected | Vitest and browser verification |
| Actual channels never accept zero paid | Vitest and browser verification; no zero-value payment record is created |
| Clear owed bill records actual receipts as appended payments and supports partial/full settlement | Vitest and browser verification |
| Cancelling Clear owed bill makes no financial or storage change | Vitest and browser verification |
| Outstanding balance uses the immutable sale total and valid payments through the reporting date | Vitest |
| v1 sales without payments remain Unverified historical balances | Vitest and browser verification |
| Historical payment intent is never inferred and no artificial payment is created | Vitest and browser verification |
| Migration activates only after the complete candidate is validated and persisted | Vitest and browser verification |
| V2 migration preserves v1 records exactly | Vitest fixtures verify sales, expenses, allocations, settings, IDs, payments, dates, and kobo values remain unchanged |
| V1 sales without payments remain Unverified after migration | Vitest and browser verification; migration adds review status only and no payment |
| Historical review status does not invent or remove money | Vitest and browser verification |
| Owner review is inspection-only | Vitest and browser verification prove no total, payment, received amount, or balance changes |
| Zero-total v2 sales require no payment | Vitest and browser verification |
| Zero-total historical v1 records remain unchanged | Vitest migration fixture preserves the zero total and adds no payment |
| Complete settlement union is validated | Vitest rejects every invalid settlement/total/payment/status combination for all seven variants |
| Historical settlement variants are migration-only | Vitest rejects historical-with-payments, historical-unverified, and historical-zero-total on newly created sales |
| Full/partial settlement totals are strict | Vitest rejects full-payment with zero/partial totals and partial-payment with zero/full totals |
| On-Credit and zero-total forbid payments | Vitest rejects payment entries under on-credit or zero-total |
| Zero-total sale is not misclassified | Vitest rejects newly created zero-total sales classified as On Credit or full-payment |
| Historical review status is valid | Vitest rejects historical-unverified with missing or invalid review status |
| New installation starts v2 | Vitest and browser verification confirm no startup write and an empty v2 in-memory ledger |
| Unmigrated v1 remains usable | Vitest and browser verification confirm v1 reads, writes, and exports continue without migration |
| Verified v1 backup gates migration | Browser verification proves migration is blocked until download/re-import/digest verification succeeds |
| V1 backup is reload-reselected | Browser closure/reload makes no backup claim until the owner re-selects and the app verifies the external file |
| Older tabs are read-only with v2 | Browser verification confirms unsupported v2 data is not projected or written |
| Older tabs cannot stale-overwrite v2 | Storage-event/stale-baseline tests and browser verification make zero conflicting writes |
| Same lock name is verified | Stage 1 source and browser verification confirms `fundflox:pilot:fundflox.pilot.ledger.v1` is shared; unverified environments fail closed |
| Migration races are prevented | Vitest and browser verification prove ordinary writes and migration are mutually exclusive under the writer lock |
| Downgrade is explicit and recoverable | Source and Vitest/browser verification prove no automatic v2-to-v1 rollback |
| Migration requires confirmation and one successful persisted write | Vitest and browser verification |
| V1 and v2 backups restore compatibly | Vitest and byte/browser verification |
| Same-key migration is coordinated by the existing writer lock | Vitest and browser verification |
| Customer identity is optional, trimmed, and stored as a sale snapshot without a customer registry | Vitest and browser verification after Stage 0 |
| Missing or incorrectly typed required fields are rejected, while legacy empty descriptive strings remain readable | Vitest |
| Storage write failure is not success | Vitest and browser verification |
| Initial read failure is `unavailable`; a later write failure for an established ledger is `unsaved` | Vitest state-transition tests and browser verification |
| Failed recovery write preserves prior state and retains a retryable candidate | Vitest and browser verification |
| Corrupted startup cannot be overwritten by normal startup/rerender persistence | Mandatory Vitest persistence-gate test plus browser verification; zero ordinary `setItem` calls and exact original raw string unchanged |
| Storage adapter has no destructive clear operation | Type-level/API test confirms only read and write capabilities are exposed |
| New installation is not called saved before first successful write | Vitest state/revision test and browser verification |
| Latest active revision alone determines Saved | Vitest revision tests |
| Coordinator updates authoritative state before publishing; React effects do not write ledger data | Vitest coordinator tests and browser verification |
| Every ledger mutation reaches one authority | Implementation inventory/test coverage proves all mutation and recovery paths converge on coordinator commit/replace/retry operations |
| Competing ledger persistence is removed | Source inspection and tests confirm no React effect, handler, restore path, reducer, or second coordinator directly writes/persists the ledger outside the coordinator |
| `retryLatest` checks the known baseline before writing | Vitest: matching baseline writes; mismatch/read failure makes zero writes and preserves candidate |
| Only the Web Lock owner can edit | Vitest coordinator gate tests and two-tab browser verification; unsupported browsers stay read-only |
| Web Lock release uses the holding promise; pending cancellation does not pass `signal` with `ifAvailable` | Vitest lease-manager tests and browser verification |
| Strict Mode lifecycle creates no duplicate coordinator or false writer ownership | Vitest lifecycle test and development browser verification |
| Stale snapshots cannot overwrite changes | Vitest coordinator tests and two-tab/external-change browser verification |
| Same-area `StorageEvent.key === null` marks stale and blocks writes | Vitest and two-tab browser verification |
| Unsaved in-memory ledger remains available | Browser verification |
| Unsaved ledger exports | Browser verification |
| Restore is validated before confirmation | Vitest and browser verification |
| Uploaded file bytes are retained independently from decoded parse text | Vitest and browser verification |
| Rejected, cancelled, or failed restore can export the original uploaded bytes byte-for-byte, including BOM/invalid UTF-8 | Vitest byte-comparison tests and browser verification |
| Pending original upload is kept until restore succeeds or explicit discard | Vitest state tests and browser verification |
| Restore persists before React replacement | Vitest and browser verification |
| Cancelled restore preserves active ledger | Browser verification |
| Failed restore preserves active ledger | Browser verification |
| Validation failure, cancellation, and write failure leave active and stored data unchanged | Vitest storage/restore tests and browser verification |
| Corrupted original remains exportable until successful explicit replacement | Vitest and browser verification |
| Raw export preserves the complete stored JavaScript string | Vitest round-trip tests for normal Unicode, lone high/low surrogates, and mixed strings; UTF-16LE has no BOM |
| Sales and expenses cannot be deleted | Browser and component-level verification |
| Linked payment history is preserved | Vitest and browser verification |
| Allocation behavior is explicit and isolated | Browser verification |
| CSV and JSON reflect unsaved state consistently | Browser and Vitest verification |
| Existing tests remain passing | `npm test` |
| Strict type check passes | `npx tsc --noEmit` |
| Lint passes | `npm run lint` |
| Production build passes | `npm run build` |

## 11. Risks and rollback considerations

### Risks

1. Older browser ledgers may contain malformed values rejected by the existing validator; FF-M1 must preserve raw data and make it exportable rather than overwrite it.
2. Removing delete controls may reduce immediate convenience.
3. Browser storage failures are difficult to distinguish from disabled privacy settings.
4. Download failure cannot always be detected by JavaScript.
5. The browser can terminate the tab before an unsaved warning is exported.
6. Web Locks are not available in every browser/context; those environments will be read-only for ledger editing under the fail-closed policy.
7. Existing duplicate payment IDs and empty descriptive strings are accepted by the current v1 validator; rejecting them would make some previously accepted v1 data inaccessible, so FF-M1 preserves them.
8. The existing validator projects recognized fields. If the compatibility preflight misses an unfamiliar property, projection could discard it; test the allow-list at every persisted object level and block before projection.
9. Web Locks coordinate only cooperating same-origin contexts. Older clients and external tools can still change storage; the event/baseline checks reduce but cannot eliminate every race.

### Rollback

- Keep the version-1 storage key unchanged.
- Do not alter existing fields or monetary values.
- Never overwrite an unresolved corrupted value during rollback or startup.
- Do not remove the ability to restore a valid exported backup.
- Keep both v1 and v2 backups when application code is reverted or upgraded.
- A code-only rollback does not convert v2 data to v1 and must not activate v1 projection logic automatically.
- Older application code encountering v2 must remain read-only/protected, not overwrite or reset v2.
- Any downgrade must be a separately confirmed, validated v2-to-v1 operation with an exported v2 backup preserved.
- After browser closure/reload, no migration or downgrade backup is assumed available. The owner must re-select the external v1 backup and the app must verify it before recovery or downgrade.
- IndexedDB convenience copies never replace this external verification requirement.
- Never perform an automatic database migration or browser localStorage rollback.

### Known non-goals

FF-M1 does not solve:

- durable cross-device storage
- automatic browser backup
- auth or business isolation
- audit-history for settings changes
- sale cancellation or void semantics
- allocation void semantics
- cloud recovery
- PostgreSQL or Supabase persistence

## 12. Required verification commands

The implementation milestone must be accepted only after:

```powershell
npx tsc --noEmit
npm test
npm run lint
npm run build
```

Use `npx.cmd` or `npm.cmd` if the Windows PowerShell execution policy blocks `.ps1` shims.

No SQL, database, dependency installation, source migration, commit, or push is required for FF-M1.

## 13. Confirmed design and staged implementation approval

The storage-integrity architecture remains accepted in principle. Revision 3.3.3 corrects Web Lock request options and finalizes the complete v2 settlement union and post-reload backup recovery behavior. It retains the existing v1 compatibility preflight, no-startup-write rule, single coordinator, Web Locks single-writer policy, read-only fallback, storage-event monitoring, persist-before-activate recovery, localStorage raw-data preservation, and deletion restrictions. It also retains byte-exact uploaded-backup preservation and all sales-settlement decisions in §5. No part of this specification authorises implementation.

### Stage 0 — Architecture decision

Finalize:

- the proposed v2 schema and version identification;
- explicit settlement representation;
- optional customer-name snapshot;
- persistent owner-review status for Unverified v1 sales;
- controlled migration behavior and explicit owner confirmation;
- preservation of v1 records, settings, and payments;
- atomic validation, persistence-before-activation, and failure recovery;
- approve the same-key strategy and verify it against existing Web Lock/multi-tab behavior;
- v1/v2 backup export and restore compatibility;
- incompatible concurrent-write and stale-baseline protection.

Stage 0 makes no code or test changes.

### Stage 1 — Migration and data-integrity foundation

Implement only after separate approval:

- v1 and v2 fixtures and validators;
- controlled migration tests;
- atomic persistence and recovery tests;
- same-key/single-writer migration tests;
- stale and incompatible concurrent-write tests;
- v1/v2 backup export and restore compatibility tests.

Stage 1 must not implement Record Sale settlement UI or Clear owed bill UI.

### Stage 2 — Sale settlement

Implement only after separate approval:

- Record Sale actual-channel choices and full-payment defaults;
- positive partial-payment entry;
- explicit On Credit with no payment record;
- optional trimmed customer-name snapshot;
- exact-kobo and immutable-total validation.

### Stage 3 — Clear owed bill

Implement only after separate approval:

- confirmed actual-money-received prompt;
- one actual channel;
- positive partial/full payment;
- append-only payment history and cancellation safety.

### Stage 4 — Reporting

Implement only after separate approval:

- dashboard summaries;
- CSV reporting;
- full, partial, credit, and Unverified historical-balance presentation.

The dedicated Debt page, CRM/customer registry, database/provider migration, Google login, Gemini, and all other separate work remain outside this scope.

### Remaining implementation choices

These choices do not alter the approved architecture or Stage boundaries:

1. Select a finite retry bound for unique-ID generation and the concrete ID source/fallback.
2. Select the concrete stable-ref/runtime-owner structure for React Strict Mode and the Web Lock lease manager.
3. Decide whether browser-only scenarios use an existing browser harness or documented manual Chromium checks.
4. Finalize non-semantic user-facing wording for read-only, stale, recovery-candidate, storage-check, and actual-payment-confirmation notices.
5. Verify the effective Web Lock name against real cross-build/browser behavior during Stage 1; repository inspection alone is not browser verification.
6. Select the concrete digest implementation and browser file-hash UI details for verified downloadable v1 backups.

No database/provider/authentication decision is introduced by this specification. Implementation approval remains separate and is still required before any source-code changes.

**Final status:** SPECIFICATION ONLY — IMPLEMENTATION NOT AUTHORIZED.