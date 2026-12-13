import { describe, expect, it } from "vitest";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import { classifyProviderError, providerErrorLogLine, unavailableReason } from "@/lib/server/providerError";
import { providerError } from "./helpers/providerErrors";

const CREDIT = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
const WORKSPACE = "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.";

describe("classifyProviderError", () => {
  it("a 400 invalid_request_error about the credit balance is unavailable (billing)", () => {
    const err = providerError(400, "invalid_request_error", CREDIT);
    expect(classifyProviderError(err)).toBe("unavailable");
    expect(unavailableReason(err)).toBe("billing");
  });

  it("a 400 invalid_request_error about workspace usage limits is unavailable (billing)", () => {
    expect(unavailableReason(providerError(400, "invalid_request_error", WORKSPACE))).toBe("billing");
  });

  it("a billing_error is unavailable (billing), whatever the status or message, and so is a 402", () => {
    expect(unavailableReason(providerError(402, "billing_error", "Payment required"))).toBe("billing");
    expect(unavailableReason(providerError(400, "billing_error", "anything"))).toBe("billing");
    expect(unavailableReason(providerError(402, null, null))).toBe("billing");
    expect(classifyProviderError(providerError(402, "billing_error", "Payment required"))).toBe("unavailable");
  });

  it("401 and 403 are unavailable (auth), whatever the body", () => {
    expect(unavailableReason(providerError(401, "authentication_error", "invalid x-api-key"))).toBe("auth");
    expect(unavailableReason(providerError(403, "permission_error", "Your API key does not have permission"))).toBe("auth");
    expect(unavailableReason(providerError(401, null, null))).toBe("auth");
  });

  it("any other 400 is other, including a billing-like type with another message", () => {
    expect(classifyProviderError(providerError(400, "invalid_request_error", "messages: field required"))).toBe("other");
    // The billing words only count on an invalid_request_error
    expect(classifyProviderError(providerError(400, "api_error", CREDIT))).toBe("other");
  });

  it("a provider 429, 500, 529 and connection failures are other (retrying may work)", () => {
    expect(classifyProviderError(providerError(429, "rate_limit_error", "Number of request tokens has exceeded your per-minute rate limit"))).toBe("other");
    expect(classifyProviderError(providerError(500, "api_error", "Internal server error"))).toBe("other");
    expect(classifyProviderError(providerError(529, "overloaded_error", "Overloaded"))).toBe("other");
    expect(classifyProviderError(new APIConnectionTimeoutError())).toBe("other");
    expect(classifyProviderError(new APIConnectionError({ message: "Connection error." }))).toBe("other");
    expect(classifyProviderError(new APIUserAbortError())).toBe("other");
  });

  it("anything that is not a provider error is other", () => {
    expect(classifyProviderError(new Error("credit balance"))).toBe("other");
    expect(classifyProviderError({ status: 401 })).toBe("other");
    expect(classifyProviderError(undefined)).toBe("other");
  });
});

describe("providerErrorLogLine", () => {
  it("names the class, status, type and request id, never the provider's message or headers", () => {
    const err = providerError(400, "invalid_request_error", CREDIT, { "request-id": "req_011", "x-secret-header": "hdr-value" });
    const line = providerErrorLogLine(err);
    expect(line).toBe("API error: provider unavailable (billing; status 400, type invalid_request_error, request req_011)");
    expect(line).not.toContain("credit");
    expect(line).not.toContain("hdr-value");
  });

  it("auth refusals log the auth class", () => {
    expect(providerErrorLogLine(providerError(401, "authentication_error", "invalid x-api-key", { "request-id": "req_2" }))).toBe(
      "API error: provider unavailable (auth; status 401, type authentication_error, request req_2)"
    );
  });

  it("other provider errors log a fixed kind and no body", () => {
    const line = providerErrorLogLine(providerError(429, "rate_limit_error", "per-minute rate limit"));
    expect(line).toBe("API error: provider error (status 429, type rate_limit_error, request none)");
    expect(providerErrorLogLine(new APIConnectionTimeoutError())).toBe(
      "API error: provider timeout (status none, type none, request none)"
    );
    expect(providerErrorLogLine(new APIConnectionError({ message: "Connection error." }))).toBe(
      "API error: provider connection (status none, type none, request none)"
    );
    expect(providerErrorLogLine(new APIUserAbortError())).toBe("API error: provider aborted (status none, type none, request none)");
  });

  it("is null for an error that did not come from the provider", () => {
    expect(providerErrorLogLine(new Error("boom"))).toBeNull();
    expect(providerErrorLogLine("boom")).toBeNull();
  });

  it("reads the classes the SDK's main entry exports (one class identity)", () => {
    expect(providerError(401, null, null)).toBeInstanceOf(APIError);
  });
});
