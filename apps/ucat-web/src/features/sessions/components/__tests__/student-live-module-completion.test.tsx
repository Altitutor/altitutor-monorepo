/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentLiveModule } from "../student-live-module";

jest.mock("../student-live-set", () => ({ StudentLiveSet: () => <p>Embedded question player</p> }));
jest.mock("../student-live-trainer", () => ({ StudentLiveTrainer: () => null }));
jest.mock("@/features/learning/components/learning-text-block", () => ({
  LearningTextBlock: () => <p>Read the lesson before finishing.</p>,
}));

const sessionId = "50000000-0000-0000-0000-000000000005";
const blockId = "a5980000-0000-4000-8000-000000000008";
const queryKey = ["ucat", "live-session", sessionId, "module", blockId];
const reading = { id: "reading", block_type: "text", content: { text: "Reading" } };
const question = { id: "question", block_type: "question", question_id: "q1" };
const solution = { id: "solution", block_type: "text", content: { text: "Solution" } };
const completion = { score_points: 2, total_points: 3, trainer_points: 24 };
const fixture = {
  title: "Decision making",
  description: null,
  activityCount: 1,
  completeCount: 0,
  completion: null,
  blocks: [reading, question, solution],
};

function renderModule(initialContent: typeof fixture | (Omit<typeof fixture, "completion"> & { completion: typeof completion })) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKey, initialContent);
  const view = render(
    <QueryClientProvider client={client}>
      <StudentLiveModule sessionId={sessionId} blockId={blockId} />
    </QueryClientProvider>,
  );
  return { client, ...view };
}

const existingFetch = global.fetch;
afterEach(() => {
  global.fetch = existingFetch;
});

it("waits for completed activities and shows the whole module's raw scores", async () => {
  const request = jest.fn().mockResolvedValue({ ok: true, json: async () => completion });
  global.fetch = request;
  const { client } = renderModule(fixture);
  expect(screen.getByRole("button", { name: "Finish learning module" })).toBeDisabled();
  expect(screen.getByText("0 of 1 activities complete")).toBeVisible();
  expect(screen.getAllByText("Read the lesson before finishing.")).toHaveLength(1);

  act(() => client.setQueryData(queryKey, { ...fixture, completeCount: 1 }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Finish learning module" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Finish learning module" }));
  expect(await screen.findByRole("heading", { name: "Learning module complete" })).toBeVisible();
  expect(request).toHaveBeenCalledWith(`/api/ucat/live-sessions/${sessionId}/finish-module`, expect.objectContaining({
    method: "POST",
    body: JSON.stringify({ blockId }),
  }));
  expect(screen.getByText("Score: 2 / 3")).toBeVisible();
  expect(screen.getByText("Skill trainer points: 24")).toBeVisible();
  expect(screen.queryByText("Embedded question player")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "View learning module" }));
  expect(screen.getAllByText("Read the lesson before finishing.")).toHaveLength(1);
  expect(screen.queryByText("Embedded question player")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Return to result" }));
  expect(screen.getByText("Score: 2 / 3")).toBeVisible();
});

it("allows a read-only module to be finished without fabricating a score", async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ score_points: null, total_points: null, trainer_points: null }),
  });
  renderModule({ ...fixture, blocks: [reading], activityCount: 0 });
  expect(screen.getByText("Read the lesson before finishing.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Finish learning module" }));
  expect(await screen.findByRole("heading", { name: "Learning module complete" })).toBeVisible();
  expect(screen.queryByText(/score:/i)).toBeNull();
});

it("restores a persisted module result with a zero score", () => {
  renderModule({ ...fixture, completeCount: 1, completion: { ...completion, score_points: 0 } });
  expect(screen.getByText("Score: 0 / 3")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Finish learning module" })).toBeNull();
});
