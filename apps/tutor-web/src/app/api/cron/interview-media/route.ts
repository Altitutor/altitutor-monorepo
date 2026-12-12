import { captureApiError } from "@/lib/sentry/capture-api-error";
import { maintainInterviewMedia } from "@altitutor/shared/interviews/server";
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import {
  createInterviewServiceClient,
  interviewApiError,
  interviewResponse,
} from "@/features/interviews/server/context";

export const maxDuration = 60;
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return interviewResponse({ error: "Unauthorized" }, 401);
  try {
    const client = createInterviewServiceClient();
    const key = process.env.DAILY_API_KEY;
    const meetingCleanup = key ? retireManualMeetingRooms(client, createManualMeetingProvider(key)).then((result) => {
      if (result.failed) captureApiError(new Error('Some meeting rooms could not be retired'), '/api/cron/interview-media/manual-meetings');
    }).catch(() => captureApiError(new Error('Manual meeting room cleanup failed'), '/api/cron/interview-media/manual-meetings')) : undefined;
    const result = await maintainInterviewMedia(
      client,
      key,
      {
        deadlineAt: Date.now() + 50_000,
        onFailure: (failure) =>
          captureApiError(
            new Error(failure.message),
            `/api/cron/interview-media/${failure.stage}`,
          ),
      },
    );
    await meetingCleanup;
    return interviewResponse(result);
  } catch (error) {
    return interviewApiError(error);
  }
}
