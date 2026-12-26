// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { READY_TIMEOUT_MS } from "./ready";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function setup(options: Record<string, unknown> = {}) {
  const app = await loadPluginApp(() => import("./app"));
  return renderSlot(app.homepageSections[0]!, { projectId: null }, {
    settings: { today: "30 minutes", prompt: "Go. Today: {today}" },
    rpc: { saveToday: (input: { today: string }) => ({ today: input.today }) },
    ...options,
  } as never);
}

describe("the button", () => {
  it("shows the saved limits and is ready to press", async () => {
    await setup();
    expect((screen.getByLabelText("Today's limits") as HTMLInputElement).value).toBe("30 minutes");
    expect((screen.getByRole("button", { name: /What needs me/ }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("saves edited limits when the field loses focus", async () => {
    const slot = await setup();
    const field = screen.getByLabelText("Today's limits");
    fireEvent.change(field, { target: { value: "10 minutes" } });
    fireEvent.blur(field);
    await waitFor(() => expect(JSON.stringify(slot.inspection.rpcCalls)).toContain("10 minutes"));
  });
  it("sends once, saves the edited limits and leaves the composer empty", async () => {
    const slot = await setup();
    const field = screen.getByLabelText("Today's limits");
    fireEvent.change(field, { target: { value: "5 minutes" } });
    fireEvent.click(screen.getByRole("button", { name: /What needs me/ }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    expect(JSON.stringify(slot.inspection.rpcCalls)).toContain("5 minutes");
    expect(slot.inspection.composer.text).toBe("");
  });
  it("puts back a half-typed message after sending", async () => {
    const slot = await setup({ composer: { text: "half-typed idea" } });
    fireEvent.click(screen.getByRole("button", { name: /What needs me/ }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    await waitFor(() => expect(slot.inspection.composer.text).toBe("half-typed idea"));
  });
  it("puts back the message and says why when sending is blocked", async () => {
    const slot = await setup({ composer: { text: "half-typed idea", submittingBlockedReason: "Pick a model first." } });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: /What needs me/ }));
    await act(() => vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 100));
    vi.useRealTimers();
    expect(slot.inspection.experimental_errorToasts).toHaveLength(1);
    expect(slot.inspection.composer.submits).toHaveLength(0);
    expect(slot.inspection.composer.text).toBe("half-typed idea");
  });
});

describe("the phone banner", () => {
  async function banner(phone: boolean) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: phone && query === "(max-width: 767px)",
      addEventListener() {},
      removeEventListener() {},
    }));
    const app = await loadPluginApp(() => import("./app"));
    const customization = app.composerCustomizations[0]!;
    renderSlot(customization.banners![0]! as never, {}, { settings: { today: "", prompt: "Go" } } as never);
    return customization;
  }
  it("shows the button on a phone, on the New thread screen only", async () => {
    const customization = await banner(true);
    expect(screen.getByRole("button", { name: /What needs me/ })).toBeTruthy();
    expect(customization.scopes).toEqual(["new-thread"]);
  });
  it("stays out of the way on wider screens, where the section shows", async () => {
    await banner(false);
    expect(screen.queryByRole("button", { name: /What needs me/ })).toBeNull();
  });
});
