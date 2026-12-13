/**
 * Server-only: read a failed model call. Some provider refusals mean the account cannot be
 * served at all (no credit left, a workspace usage limit reached, a key that is rejected or not
 * allowed), and retrying will not help. Billing is a `billing_error` (or a 402), or a 400
 * `invalid_request_error` whose message names the credit balance or usage limits; auth is any
 * 401 or 403. The route answers those with a 503 and its own message.
 * Everything else (timeouts, provider 429s and 5xx, our own bugs) keeps the generic 500.
 *
 * Nothing from the provider's reply is ever sent to the browser, and the log line names only
 * the class, status, error type and request id: never the response body or headers.
 */
import "server-only";
// The error classes from their own entry point (the route tests mock the SDK's main entry).
import { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from "@anthropic-ai/sdk/core/error";

export type ProviderErrorClass = "unavailable" | "other";

/** Why the account cannot be served: billing (credit, usage limits) or auth (key, permission). */
export type UnavailableReason = "billing" | "auth";

/** The provider's own error message, from the parsed body (`{error: {type, message}}`). */
function providerMessage(err: APIError): string {
  const body = err.error as { error?: { message?: unknown } } | undefined;
  const inner = body?.error?.message;
  return typeof inner === "string" ? inner : "";
}

const BILLING_MESSAGE = /credit balance|usage limits?/i;

/** The reason an error means the account cannot be served, or null for any other failure. */
export function unavailableReason(err: unknown): UnavailableReason | null {
  if (!(err instanceof APIError)) return null;
  if (err.type === "billing_error" || err.status === 402) return "billing";
  if (err.status === 401 || err.status === 403) return "auth";
  if (err.status === 400 && err.type === "invalid_request_error" && BILLING_MESSAGE.test(providerMessage(err))) {
    return "billing";
  }
  return null;
}

/** "unavailable" when retrying cannot help (billing or auth), else "other". */
export function classifyProviderError(err: unknown): ProviderErrorClass {
  return unavailableReason(err) ? "unavailable" : "other";
}

/** A fixed name for a provider error class (class names do not survive minification). */
function providerErrorKind(err: APIError): string {
  if (err instanceof APIConnectionTimeoutError) return "timeout";
  if (err instanceof APIConnectionError) return "connection";
  if (err instanceof APIUserAbortError) return "aborted";
  return "error";
}

/**
 * One log line for a failed provider call: the class, status, error type and request id only,
 * never the response body, the provider's message or the headers. Null for an error that did
 * not come from the provider (the route logs those as before).
 */
export function providerErrorLogLine(err: unknown): string | null {
  if (!(err instanceof APIError)) return null;
  const details = `status ${err.status ?? "none"}, type ${err.type ?? "none"}, request ${err.requestID ?? "none"}`;
  const reason = unavailableReason(err);
  if (reason) return `API error: provider unavailable (${reason}; ${details})`;
  return `API error: provider ${providerErrorKind(err)} (${details})`;
}
