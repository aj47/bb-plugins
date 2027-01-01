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
    settings: { prompt: "Go. {note}" },
    ...options,
  } as never);
}

describe("the button", () => {
  it("starts with an empty note and is ready to press", async () => {
    await setup();
    expect((screen.getByLabelText("Note for this thread") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: /What needs me/ }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("sends once, then clears the note and the composer", async () => {
    const slot = await setup();
    const field = screen.getByLabelText("Note for this thread") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "5 minutes" } });
    fireEvent.click(screen.getByRole("button", { name: /What needs me/ }));
    await waitFor(() => expect(slot.inspection.composer.submits).toHaveLength(1));
    await waitFor(() => expect(field.value).toBe(""));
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
    const field = screen.getByLabelText("Note for this thread") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "5 minutes" } });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: /What needs me/ }));
    await act(() => vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS + 100));
    vi.useRealTimers();
    expect(slot.inspection.experimental_errorToasts).toHaveLength(1);
    expect(slot.inspection.composer.submits).toHaveLength(0);
    expect(field.value).toBe("5 minutes");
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
    renderSlot(customization.banners![0]! as never, {}, { settings: { prompt: "Go" } } as never);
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
