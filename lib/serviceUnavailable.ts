/**
 * The AI service cannot be used on our side (the provider refused the account: billing or
 * access). Retrying in a moment will not fix it, and the user did nothing wrong. Client-safe:
 * the route sends this code with a 503, and the page, the debrief failure card and the drill
 * screen show this message whenever they see the code.
 */
export const SERVICE_UNAVAILABLE_CODE = "service_unavailable";

export const SERVICE_UNAVAILABLE =
  "The AI service is unavailable right now. This is on our side, not yours; try again later.";

/** The outage message for a failed /api/negotiate response, or null when it is another failure. */
export function serviceUnavailableMessage(status: number, body: unknown): string | null {
  if (status !== 503 || typeof body !== "object" || body === null) return null;
  return (body as Record<string, unknown>).code === SERVICE_UNAVAILABLE_CODE ? SERVICE_UNAVAILABLE : null;
}
