import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

async function headerMap(): Promise<Record<string, string>> {
  const rules = await nextConfig.headers!();
  expect(rules).toHaveLength(1);
  expect(rules[0].source).toBe("/(.*)");
  return Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
}

describe("next.config security headers", () => {
  it("allows the microphone for this site only, for voice input; camera and location stay off", async () => {
    const policy = (await headerMap())["Permissions-Policy"];
    expect(policy).toBe("camera=(), microphone=(self), geolocation=()");
    // Never every origin, and never a third party
    expect(policy).not.toContain("microphone=*");
    expect(policy).not.toMatch(/microphone=\(self [^)]/);
  });

  it("keeps the CSP: own origin only for connections, no framing", async () => {
    const csp = (await headerMap())["Content-Security-Policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("keeps the other headers", async () => {
    const headers = await headerMap();
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });
});
