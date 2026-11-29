import { ApiError } from "../../lib/api-client";
import {
  UCAT_QUOTA_AREA_LABELS,
  type QuotaExceededPayload,
} from "./types/quota";

export function getQuotaLimit(error: unknown): QuotaExceededPayload | null {
  if (!(error instanceof ApiError) || error.body.code !== "QUOTA_EXCEEDED")
    return null;
  const body = error.body;
  if (
    typeof body.area !== "string" ||
    !Object.hasOwn(UCAT_QUOTA_AREA_LABELS, body.area) ||
    typeof body.limit !== "number" ||
    !Number.isFinite(body.limit) ||
    body.limit < 0 ||
    typeof body.used !== "number" ||
    !Number.isFinite(body.used) ||
    !["day", "week", "month"].includes(String(body.period))
  )
    return null;
  return body as QuotaExceededPayload;
}
