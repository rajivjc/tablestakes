import { APIError } from "@anthropic-ai/sdk/core/error";

/**
 * A provider error as the SDK builds it from an HTTP error response: the parsed body
 * `{type: "error", error: {type, message}}` and the response headers.
 */
export function providerError(
  status: number,
  type: string | null,
  message: string | null,
  headers: Record<string, string> = {}
): APIError {
  const body = type === null && message === null ? undefined : { type: "error", error: { type, message } };
  return APIError.generate(status, body, undefined, new Headers(headers));
}
