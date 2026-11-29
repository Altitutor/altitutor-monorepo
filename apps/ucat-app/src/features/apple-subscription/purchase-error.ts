import { createPurchaseError, getUserFriendlyErrorMessage } from "expo-iap";

/** expo-iap 6.5 can reject restore with an unnormalised Expo bridge envelope. */
export function normalizeApplePurchaseError(value: unknown): unknown {
  const message = value instanceof Error ? value.message : undefined;
  const marker = "OPENIAP_ERROR_JSON:";
  if (!message?.includes(marker)) return value;
  const payload = message.slice(message.indexOf(marker) + marker.length);
  try {
    const envelope: unknown = JSON.parse(
      payload.slice(payload.indexOf("{"), payload.lastIndexOf("}") + 1),
    );
    if (
      typeof envelope === "object" &&
      envelope !== null &&
      "platform" in envelope &&
      envelope.platform === "ios" &&
      "code" in envelope &&
      typeof envelope.code === "string"
    ) {
      return createPurchaseError({
        platform: "ios",
        code: envelope.code,
        message: getUserFriendlyErrorMessage({ code: envelope.code }),
      });
    }
  } catch {
    // A malformed bridge payload is still a failure, never a cancellation.
  }
  return new Error("Apple could not complete this request. Please try again.");
}
