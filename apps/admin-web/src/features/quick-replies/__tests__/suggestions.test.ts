import { reviewSuggestions, type Interpretation } from "../suggestions";

const base = {
  source: { kind: "message" as const, id: "incoming" },
  outboundId: "promise",
  students: [{ id: "student", name: "Sam Reader" }],
  sessions: [{
    id: "original",
    studentId: "student",
    startsAt: "2026-12-03T06:30:00Z",
    subject: "Methods",
    absenceRecorded: false,
    replacementAt: null,
  }],
  enquiry: null,
};
const interpretation: Interpretation = {
  reply: "I'll check whether a make-up class is available.",
  action: { kind: "absence", studentId: "student", sessionId: "original" },
  followThrough: [{
    sourceId: "promise", studentId: "student", sessionId: "original",
    kind: "replacement", promisedAt: "2026-12-05T00:00:00+10:30", promisedDay: null, promisedClass: null,
  }],
};

describe("quick-reply review", () => {
  it("opens the existing absence flow for an evidenced student and session", () => {
    expect(reviewSuggestions(base, interpretation)).toMatchObject({
      action: { kind: "absence", studentId: "student", sessionId: "original" },
      followThrough: [{ sourceId: "promise", state: "open" }],
    });
  });

  it("requests clarification when the proposed session belongs to another student", () => {
    const sessions = [{ ...base.sessions[0], studentId: "sibling" }];
    expect(reviewSuggestions({ ...base, sessions }, interpretation)).toMatchObject({
      action: { kind: "clarify" }, followThrough: [],
    });
  });

  it("keeps a mismatched replacement open and only confirms the verified placement", () => {
    const check = (replacementAt: string) => reviewSuggestions({
      ...base,
      sessions: [{ ...base.sessions[0], absenceRecorded: true, replacementAt }],
    }, interpretation);
    expect(check("2026-12-04T07:00:00Z").followThrough[0]?.state).toBe("mismatch");
    expect(check("2026-12-04T13:30:00Z")).toMatchObject({
      action: null,
      followThrough: [{ state: "confirm" }],
    });
  });

  it("flags an incorrect class even when its start time matches the promise", () => {
    const checked = reviewSuggestions({
      ...base,
      sessions: [{
        ...base.sessions[0], absenceRecorded: true,
        replacementAt: "2026-12-04T13:30:00Z", replacementLabels: ["Methods 10"],
      }],
    }, {
      ...interpretation,
      followThrough: [{ ...interpretation.followThrough[0], promisedClass: "Methods 1" }],
    });
    expect(checked.followThrough).toMatchObject([{ state: "mismatch", reply: null }]);
  });

  it("checks a promised day without carrying forward an earlier precise time", () => {
    const check = (replacementAt: string) => reviewSuggestions({
      ...base, sessions: [{ ...base.sessions[0], replacementAt, absenceRecorded: true }],
    }, {
      ...interpretation,
      followThrough: [{ ...interpretation.followThrough[0], promisedAt: null, promisedDay: "2026-12-05" }],
    }).followThrough[0]?.state;
    expect(check("2026-12-05T01:00:00Z")).toBe("confirm");
    expect(check("2026-12-06T01:00:00Z")).toBe("mismatch");
  });

  it("offers the explicit Mail link workflow before using a parent's child records", () => {
    expect(reviewSuggestions({
      ...base, students: [], sessions: [], parentEmailThreadId: "email-thread",
    }, interpretation)).toMatchObject({ action: { kind: "link-student", threadId: "email-thread" } });
  });

  it("uses an existing enquiry when the same source has already been captured", () => {
    expect(reviewSuggestions({
      ...base, enquiry: { eligible: true, journeyId: "journey", trialBooked: false },
    }, {
      reply: null, action: { kind: "enquiry", studentId: null, sessionId: null }, followThrough: [],
    }).action).toEqual({ kind: "existing-enquiry", journeyId: "journey" });
  });
});
