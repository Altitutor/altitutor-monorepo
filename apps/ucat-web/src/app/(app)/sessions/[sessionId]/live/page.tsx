import { StudentLiveSession } from "@/features/sessions/components/student-live-session";

export default async function StudentLiveSessionRoute({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <StudentLiveSession sessionId={sessionId} />;
}
