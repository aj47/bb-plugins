import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { READY_TIMEOUT_MS, whenReady } from "./ready";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function settledAfter(ms: number, composer: { isSubmittingBlocked: boolean }) {
  let settled = false;
  void whenReady(composer).then(() => (settled = true));
  await vi.advanceTimersByTimeAsync(ms);
  return () => settled;
}

it("waits for bb to notice the filled-in draft", async () => {
  const composer = { isSubmittingBlocked: true };
  const settled = await settledAfter(500, composer);
  expect(settled()).toBe(false);
  composer.isSubmittingBlocked = false;
  await vi.advanceTimersByTimeAsync(50);
  expect(settled()).toBe(true);
});

it("gives up after the timeout so bb can say why", async () => {
  const settled = await settledAfter(READY_TIMEOUT_MS + 100, { isSubmittingBlocked: true });
  expect(settled()).toBe(true);
});
