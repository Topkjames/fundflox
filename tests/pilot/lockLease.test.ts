import { describe, expect, it, vi } from "vitest";
import {
  createNavigatorPilotLockRequest,
  PilotWriterLease,
} from "../../lib/pilot/lockLease";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("PilotWriterLease", () => {
  it("holds an acquired lock until cleanup resolves the holding promise", async () => {
    const callback = deferred<(granted: boolean) => Promise<void>>();
    const request = vi.fn((_name: string, onLock: (granted: boolean) => Promise<void>) => {
      callback.resolve(onLock);
      return new Promise<void>(() => {});
    });
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];

    lease.start((state) => access.push(state.state));
    const onLock = await callback.promise;
    const held = onLock(true);
    expect(access).toContain("owner");

    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await expect(held).resolves.toBeUndefined();
    expect(access[access.length - 1]).toBe("read-only");
  });

  it("ignores a stale lock grant after cleanup", async () => {
    let onLock: ((granted: boolean) => Promise<void>) | null = null;
    const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
      onLock = callback;
      return new Promise<void>(() => {});
    });
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];

    lease.start((state) => access.push(state.state));
    expect(request).toHaveBeenCalledTimes(1);
    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));

    await onLock!(true);
    expect(access).toContain("read-only");
    expect(access).not.toContain("owner");
  });

  it("does not grant ownership while cleanup is pending", async () => {
    let onLock: ((granted: boolean) => Promise<void>) | null = null;
    const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
      onLock = callback;
      return new Promise<void>(() => {});
    });
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];

    lease.start((state) => access.push(state.state));
    lease.stop();
    await onLock!(true);

    expect(access).not.toContain("owner");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(access[access.length - 1]).toBe("read-only");
  });

  it("retries contention and remains read-only until a later request is granted", async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
        attempts += 1;
        return callback(attempts > 1);
      });
      const lease = new PilotWriterLease(request, "test-lock");
      const access: string[] = [];

      lease.start((state) => access.push(state.state));
      await flushMicrotasks();
      expect(access[access.length - 1]).toBe("read-only");
      expect(access).not.toContain("owner");
      expect(request).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(999);
      expect(request).toHaveBeenCalledTimes(1);
      expect(access).not.toContain("owner");

      await vi.advanceTimersByTimeAsync(1);
      expect(request).toHaveBeenCalledTimes(2);
      expect(access[access.length - 1]).toBe("owner");

      lease.stop();
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("automatically acquires after the current owner releases the lock", async () => {
    vi.useFakeTimers();
    try {
      let lockHeld = false;
      const request = vi.fn(async (_name: string, callback: (granted: boolean) => Promise<void>) => {
        if (lockHeld) {
          await callback(false);
          return;
        }
        lockHeld = true;
        try {
          await callback(true);
        } finally {
          lockHeld = false;
        }
      });
      const owner = new PilotWriterLease(request, "test-lock");
      const waiting = new PilotWriterLease(request, "test-lock");
      const ownerAccess: string[] = [];
      const waitingAccess: string[] = [];

      owner.start((state) => ownerAccess.push(state.state));
      waiting.start((state) => waitingAccess.push(state.state));
      await flushMicrotasks();
      expect(ownerAccess[ownerAccess.length - 1]).toBe("owner");
      expect(waitingAccess[waitingAccess.length - 1]).toBe("read-only");

      owner.stop();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1_000);

      expect(waitingAccess[waitingAccess.length - 1]).toBe("owner");
      expect(request).toHaveBeenCalledTimes(3);

      waiting.stop();
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a scheduled retry when stopped", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) =>
        callback(false),
      );
      const lease = new PilotWriterLease(request, "test-lock");
      const access: string[] = [];

      lease.start((state) => access.push(state.state));
      await flushMicrotasks();
      expect(request).toHaveBeenCalledTimes(1);

      lease.stop();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(5_000);

      expect(request).toHaveBeenCalledTimes(1);
      expect(access[access.length - 1]).toBe("read-only");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not duplicate a retry request during immediate Strict Mode cleanup and restart", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) =>
        callback(false),
      );
      const lease = new PilotWriterLease(request, "test-lock");
      const access: string[] = [];
      const onAccess = (state: { state: string }) => access.push(state.state);

      lease.start(onAccess);
      await flushMicrotasks();
      lease.stop();
      lease.start(onAccess);
      expect(request).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(request).toHaveBeenCalledTimes(2);

      lease.stop();
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a stale callback from a retried request after stop", async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      let retryCallback: ((granted: boolean) => Promise<void>) | null = null;
      const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
        attempts += 1;
        if (attempts === 1) return callback(false);
        retryCallback = callback;
        return new Promise<void>(() => {});
      });
      const lease = new PilotWriterLease(request, "test-lock");
      const access: string[] = [];

      lease.start((state) => access.push(state.state));
      await flushMicrotasks();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(request).toHaveBeenCalledTimes(2);

      lease.stop();
      await vi.advanceTimersByTimeAsync(0);
      await retryCallback!(true);

      expect(access).not.toContain("owner");
      expect(access[access.length - 1]).toBe("read-only");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not issue duplicate concurrent lock requests", async () => {
    const request = vi.fn(() => new Promise<void>(() => {}));
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];
    const onAccess = (state: { state: string }) => access.push(state.state);

    lease.start(onAccess);
    lease.start(onAccess);
    lease.start(onAccess);

    expect(request).toHaveBeenCalledTimes(1);
    expect(access).toEqual(["acquiring", "acquiring", "acquiring"]);
    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it("does not duplicate a held lease during immediate Strict Mode setup-cleanup-setup", async () => {
    let onLock: ((granted: boolean) => Promise<void>) | null = null;
    const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
      onLock = callback;
      return new Promise<void>(() => {});
    });
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];
    const onAccess = (state: { state: string }) => access.push(state.state);

    lease.start(onAccess);
    const held = onLock!(true);
    expect(request).toHaveBeenCalledTimes(1);
    lease.stop();
    lease.start(onAccess);
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(request).toHaveBeenCalledTimes(1);
    expect(access[access.length - 1]).toBe("owner");
    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await held;
  });

  it("fails closed when Web Locks are unavailable or another tab owns the lock", async () => {
    const unavailable = new PilotWriterLease(null, "test-lock");
    const unavailableAccess: string[] = [];
    unavailable.start((state) => unavailableAccess.push(state.state));
    expect(unavailableAccess).toEqual(["read-only"]);

    const request = vi.fn(async (_name: string, callback: (granted: boolean) => Promise<void>) => {
      await callback(false);
    });
    const contended = new PilotWriterLease(request, "test-lock");
    const contendedAccess: string[] = [];
    contended.start((state) => contendedAccess.push(state.state));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(contendedAccess).toContain("read-only");
  });

  it("reports acquisition errors without retrying indefinitely", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(async () => {
        throw new Error("lock denied");
      });
      const lease = new PilotWriterLease(request, "test-lock");
      const access: { state: string; reason?: string }[] = [];

      lease.start((state) => access.push(state));
      await flushMicrotasks();

      expect(access[access.length - 1]).toEqual({
        state: "read-only",
        reason: "lock denied",
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests a lock with ifAvailable and no incompatible signal option", async () => {
    const optionsSeen: LockOptions[] = [];
    const request = vi.fn(async (
      _name: string,
      options: LockOptions,
      callback: (lock: Lock | null) => Promise<void>,
    ) => {
      optionsSeen.push(options);
      await callback({ name: "fundflox:pilot:test", mode: "exclusive" });
    });
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { locks: { request } } as unknown as Navigator);

    try {
      const requestLock = createNavigatorPilotLockRequest();
      expect(requestLock).not.toBeNull();
      const granted: boolean[] = [];
      await requestLock!("fundflox:pilot:test", async (hasLock) => {
        granted.push(hasLock);
      });

      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(
        "fundflox:pilot:test",
        { mode: "exclusive", ifAvailable: true },
        expect.any(Function),
      );
      expect("signal" in optionsSeen[0]).toBe(false);
      expect(granted).toEqual([true]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reacquires after a released lease", async () => {
    let grantedCallbacks = 0;
    const request = vi.fn((_name: string, callback: (granted: boolean) => Promise<void>) => {
      grantedCallbacks += 1;
      return callback(true);
    });
    const lease = new PilotWriterLease(request, "test-lock");
    const access: string[] = [];

    lease.start((state) => access.push(state.state));
    await Promise.resolve();
    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
    lease.start((state) => access.push(state.state));
    await Promise.resolve();

    expect(grantedCallbacks).toBe(2);
    expect(access[access.length - 1]).toBe("owner");
    lease.stop();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
});
