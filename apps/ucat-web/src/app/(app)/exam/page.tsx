import { ExamRoutePage } from "@/features/exam-experience/components/exam-route-page";
import { PaidCheckoutSuccessGate } from "@/features/subscription/components/paid-checkout-success-gate";

type ExamRouteProps = {
  searchParams: Promise<{ checkout?: string; practiceSessionId?: string | string[] }>;
};

export default async function ExamRoute({ searchParams }: ExamRouteProps) {
  const { checkout, practiceSessionId } = await searchParams;
  const resumePracticeSessionId = typeof practiceSessionId === "string"
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(practiceSessionId)
    ? practiceSessionId
    : undefined;

  return (
    <PaidCheckoutSuccessGate active={checkout === "success"} returnPath="/exam">
      <ExamRoutePage resumePracticeSessionId={resumePracticeSessionId} />
    </PaidCheckoutSuccessGate>
  );
}
