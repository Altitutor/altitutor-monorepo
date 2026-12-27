/** @jest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ProgressAccessGuard } from "../progress-access-guard";

jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("../../hooks/use-progress", () => ({
  useProgressSummary: () => ({
    data: { sectionProgress: [], hasPartialSessionWork: true },
    isLoading: false,
  }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("opens Progress for a student whose only work is a partial live attempt", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  document.body.appendChild(container);
  try {
    await act(async () => root.render(
      <ProgressAccessGuard><p>Saved session answers</p></ProgressAccessGuard>,
    ));
    expect(container.textContent).toContain("Saved session answers");
    expect(document.body.textContent).not.toContain("Complete a question first");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
