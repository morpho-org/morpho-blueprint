import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";
import { TooltipProvider } from "@/common/components/ui/tooltip";

/** Renders components as the app does, in jsdom with fake timers, for tests that type and click. */
export function setupRender() {
  let root: Root;
  let container: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((element) => element.textContent === name) as HTMLButtonElement;

  /** The field of the amount input under `label`: its input, error, "Available" and Max. */
  const field = (label: string) =>
    [...container.querySelectorAll("label")].find((element) => element.textContent === label)?.parentElement
      ?.parentElement as HTMLElement;

  return {
    text: () => container.textContent,
    wait,
    button,
    async render(element: ReactElement) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      await act(async () =>
        root.render(createElement(QueryClientProvider, { client }, createElement(TooltipProvider, null, element))),
      );
      await wait(1_000);
    },
    async type(label: string, amount: string) {
      const input = field(label).querySelector("input") as HTMLInputElement;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setValue?.call(input, amount);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await wait(1_000);
    },
    async max(label: string) {
      const max = [...field(label).querySelectorAll("button")].find((element) => element.textContent === "Max");
      await act(async () => max?.click());
      await wait(1_000);
    },
    async click(name: string) {
      await act(async () => {
        // Radix tabs open on mousedown, everything else on click.
        button(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        button(name).click();
      });
      await wait(1_000);
    },
    async toggle() {
      await act(async () => (container.querySelector('[role="switch"]') as HTMLButtonElement).click());
      await wait(1_000);
    },
    /** The figures on the metric or preview row called `name`; a preview has what it is now, then what it becomes. */
    figures(name: string) {
      const title = [...container.querySelectorAll("span, p")].find((element) => element.textContent === name);
      return [...(title?.parentElement?.querySelectorAll("data") ?? [])].map((element) => Number(element.value));
    },
  };
}
