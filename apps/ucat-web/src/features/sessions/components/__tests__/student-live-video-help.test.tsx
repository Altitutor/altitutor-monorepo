/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentLiveModule } from "../student-live-module";

jest.mock("../student-live-set", () => ({ StudentLiveSet: () => null }));
jest.mock("../student-live-trainer", () => ({ StudentLiveTrainer: () => null }));

it("DEV-598 offers neutral live video help without treating iframe events as failures", async () => {
  const sessionId = "50000000-0000-0000-0000-000000000005";
  const blockId = "a5980000-0000-4000-8000-000000000008";
  const key = ["ucat", "live-session", sessionId, "module", blockId];
  const first = "http://127.0.0.1:52901/lesson-one";
  const second = "http://127.0.0.1:52901/lesson-two";
  const lesson = (url: string) => ({ title: "Logical puzzle foundations", description: null, activityCount: 0, completeCount: 0, completion: null, blocks: [{ id: "a5980000-0000-4000-8000-000000000031", block_type: "video", content: { url }, skill_trainer_id: null, question_id: null, question_stem_id: null }] });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(key, lesson(first));
  render(<QueryClientProvider client={client}><StudentLiveModule sessionId={sessionId} blockId={blockId} /></QueryClientProvider>);
  expect(screen.getByTitle("Lesson video").getAttribute("src")).toBe(first);
  expect(screen.getByText("If the video does not play, check your connection and try again.")).toBeTruthy();
  fireEvent.error(screen.getByTitle("Lesson video"));
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => client.setQueryData(key, lesson(second)));
  await waitFor(() => expect(screen.getByTitle("Lesson video").getAttribute("src")).toBe(second));
  expect(screen.getByText("If the video does not play, check your connection and try again.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
