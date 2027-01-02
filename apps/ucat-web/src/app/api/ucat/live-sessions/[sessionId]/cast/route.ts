import { readLiveCastProjection } from "@/lib/ucat/live-sessions/cast-projection";

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const generation = new URL(request.url).searchParams.get("generation");
  return readLiveCastProjection({ sessionId, generation: generation === null ? null : Number(generation) });
}
