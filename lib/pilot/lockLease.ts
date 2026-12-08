import { PilotWriterAccess } from "./ledgerCoordinator";

const LOCK_RETRY_DELAY_MS = 1_000;

export type PilotLockRequest = (
  name: string,
  callback: (granted: boolean) => Promise<void>,
) => Promise<void>;

export function createNavigatorPilotLockRequest(): PilotLockRequest | null {
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !window.isSecureContext ||
    !navigator.locks
  ) return null;

  return async (name, callback) => {
    await navigator.locks.request(
      name,
      { mode: "exclusive", ifAvailable: true },
      (lock) => callback(lock !== null),
    );
  };
}

export class PilotWriterLease {
  private active = false;
  private generation = 0;
  private pendingGeneration: number | null = null;
  private releaseHoldingPromise: (() => void) | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private onAccess: ((access: PilotWriterAccess) => void) | null = null;

  constructor(
    private readonly requestLock: PilotLockRequest | null,
    private readonly lockName: string,
  ) {}

  start(onAccess: (access: PilotWriterAccess) => void): void {
    this.onAccess = onAccess;
    this.active = true;
    if (this.cleanupTimer !== null) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }

    if (this.releaseHoldingPromise) {
      onAccess({ state: "owner" });
      return;
    }
    if (this.pendingGeneration !== null) {
      onAccess({ state: "acquiring" });
      return;
    }
    if (this.retryTimer !== null) {
      onAccess({ state: "read-only", reason: "Another tab is editing this ledger." });
      return;
    }
    if (!this.requestLock) {
      onAccess({ state: "read-only", reason: "Web Locks are unavailable in this browser context." });
      return;
    }

    const generation = ++this.generation;
    this.pendingGeneration = generation;
    onAccess({ state: "acquiring" });
    let contended = false;

    void this.requestLock(this.lockName, async (granted) => {
      if (!this.active || generation !== this.generation || this.cleanupTimer !== null) {
        if (this.pendingGeneration === generation) this.pendingGeneration = null;
        return;
      }
      if (!granted) {
        contended = true;
        this.emit({ state: "read-only", reason: "Another tab is editing this ledger." });
        return;
      }

      if (this.pendingGeneration === generation) this.pendingGeneration = null;
      let release!: () => void;
      const holdingPromise = new Promise<void>((resolve) => {
        release = resolve;
      });
      this.releaseHoldingPromise = release;
      this.emit({ state: "owner" });
      await holdingPromise;
    }).then(() => {
      if (this.pendingGeneration === generation) this.pendingGeneration = null;
      if (contended) this.scheduleRetry(generation);
    }).catch((error: unknown) => {
      if (generation !== this.generation) return;
      if (this.pendingGeneration === generation) this.pendingGeneration = null;
      this.emit({
        state: "read-only",
        reason: error instanceof Error ? error.message : "Web Lock acquisition failed.",
      });
    });
  }

  stop(): void {
    if (this.cleanupTimer !== null) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = null;
      this.active = false;
      this.generation += 1;
      this.pendingGeneration = null;
      if (this.retryTimer !== null) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }

      const release = this.releaseHoldingPromise;
      this.releaseHoldingPromise = null;
      this.emit({ state: "read-only", reason: "This tab no longer owns the writer lock." });
      if (release) release();
    }, 0);
  }

  private scheduleRetry(generation: number): void {
    if (
      !this.active ||
      generation !== this.generation ||
      this.cleanupTimer !== null ||
      this.retryTimer !== null
    ) return;

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (
        !this.active ||
        generation !== this.generation ||
        this.cleanupTimer !== null ||
        this.pendingGeneration !== null ||
        this.releaseHoldingPromise
      ) return;
      const onAccess = this.onAccess;
      if (onAccess) this.start(onAccess);
    }, LOCK_RETRY_DELAY_MS);
  }

  private emit(access: PilotWriterAccess): void {
    this.onAccess?.(access);
  }
}
