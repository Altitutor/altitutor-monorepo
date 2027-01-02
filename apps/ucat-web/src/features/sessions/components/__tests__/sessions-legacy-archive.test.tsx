/** @jest-environment jsdom */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { SessionsListPage } from "../sessions-list-page";

const now = Date.now();
const day = 24 * 60 * 60 * 1000;
const legacyId = "50000000-0000-0000-0000-000000000005";
const earlyLiveLegacyId = "a6860000-0000-4000-8000-000000000077";
const liveId = "a5980000-0000-4000-8000-000000000008";
const pastLiveId = "a5980000-0000-4000-8000-000000000007";
const sessions = [
  { session_id: earlyLiveLegacyId, session_student_id: "10000000-0000-0000-0000-000000000001", subject_name: "UCAT", start_at: new Date(now + day).toISOString(), end_at: new Date(now + day + 3600000).toISOString(), tutor_log_marked_absent: false },
  { session_id: legacyId, session_student_id: "10000000-0000-0000-0000-000000000001", subject_name: "UCAT", start_at: new Date(now - 3 * day).toISOString(), end_at: new Date(now - 3 * day + 3600000).toISOString(), tutor_log_marked_absent: false },
  { session_id: liveId, session_student_id: "10000000-0000-0000-0000-000000000001", subject_name: "UCAT", start_at: new Date(now + 4 * day).toISOString(), end_at: new Date(now + 4 * day + 3600000).toISOString(), tutor_log_marked_absent: false },
  { session_id: pastLiveId, session_student_id: "10000000-0000-0000-0000-000000000001", subject_name: "UCAT", start_at: new Date(now - 4 * day).toISOString(), end_at: new Date(now - 4 * day + 3600000).toISOString(), tutor_log_marked_absent: false },
];
jest.mock("@/features/layout", () => ({ UcatPageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
jest.mock("@/features/sessions/hooks/use-sessions", () => ({
  useStudentUcatSessions: () => ({ data: sessions, isLoading: false, error: null }),
  useStudentLegacySessionIds: () => ({ data: [legacyId, earlyLiveLegacyId], isLoading: false, error: null }),
  useStudentSessionLifecycle: () => ({ data: [legacyId, liveId, pastLiveId, earlyLiveLegacyId].map((session_id) => ({
    session_id,
    started_at: session_id === earlyLiveLegacyId ? new Date(now).toISOString() : null,
    ended_at: null,
  })), isLoading: false, error: null }),
}));

it("DEV-598 keeps legacy resource-only sessions in the archive rather than the live list", () => {
  const { container } = render(<SessionsListPage />);
  expect(container.querySelectorAll(`a[href='/sessions/${legacyId}/history']`)).toHaveLength(1);
  expect(container.querySelectorAll(`a[href='/sessions/${legacyId}/live']`)).toHaveLength(0);
  expect(container.querySelectorAll(`a[href='/sessions/${liveId}']`)).toHaveLength(1);
  expect(container.querySelectorAll(`a[href='/sessions/${pastLiveId}']`)).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Show previous sessions" }));
  expect(container.querySelectorAll(`a[href='/sessions/${pastLiveId}']`)).toHaveLength(1);
  expect(container.querySelectorAll(`a[href='/sessions/${legacyId}/live']`)).toHaveLength(0);
});

it("lets assigned students join a room already started before its legacy conversion", () => {
  const { container } = render(<SessionsListPage />);
  expect(container.querySelector(`a[href='/sessions/${earlyLiveLegacyId}']`)).toHaveTextContent('Join session');
  expect(container.querySelector(`a[href='/sessions/${earlyLiveLegacyId}/history']`)).toBeNull();
});
