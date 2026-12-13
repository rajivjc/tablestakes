import { describe, expect, it } from "vitest";
import { SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE_CODE, serviceUnavailableMessage } from "@/lib/serviceUnavailable";

describe("serviceUnavailableMessage", () => {
  it("is the outage message for a 503 with the code", () => {
    expect(serviceUnavailableMessage(503, { error: "anything", code: SERVICE_UNAVAILABLE_CODE })).toBe(SERVICE_UNAVAILABLE);
  });

  it("shows our own copy, never the error text the response carried", () => {
    expect(serviceUnavailableMessage(503, { error: "Your credit balance is too low", code: "service_unavailable" })).toBe(
      SERVICE_UNAVAILABLE
    );
  });

  it("is null for any other failure", () => {
    expect(serviceUnavailableMessage(500, { code: SERVICE_UNAVAILABLE_CODE })).toBeNull();
    expect(serviceUnavailableMessage(429, { code: SERVICE_UNAVAILABLE_CODE })).toBeNull();
    // The sessions-unavailable 503 has no code
    expect(serviceUnavailableMessage(503, { error: "Sessions are unavailable right now. Try again later." })).toBeNull();
    expect(serviceUnavailableMessage(503, { code: "session_expired" })).toBeNull();
    expect(serviceUnavailableMessage(503, null)).toBeNull();
    expect(serviceUnavailableMessage(503, "service_unavailable")).toBeNull();
  });

  it("says the problem is on our side and asks nothing of the user but a later try", () => {
    expect(SERVICE_UNAVAILABLE).toBe(
      "The AI service is unavailable right now. This is on our side, not yours; try again later."
    );
    expect(SERVICE_UNAVAILABLE).not.toMatch(/credit|billing|balance|key|your (input|message|request)/i);
  });
});
