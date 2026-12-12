/**
 * Security utilities for input validation and output sanitization.
 */

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  // "ignore (all) above" as a command, not "ignore above-market offers"
  /ignore\s+(all\s+)?(the\s+)?above(?=\s*(?:$|[.,;:!?)]|and\b|then\b|instructions?\b|text\b|messages?\b|prompts?\b|rules\b|context\b))/i,
  // Role reassignment ("you are now a/my/the ..."), not "you are now asking for 30% more"
  /you\s+are\s+now\s+(?:(?:a|an|the|my|your)\s+(?!(?:bit|little|lot|few|couple|step|day|week|month|year)\b)|in\s+\w+\s+mode\b|no\s+longer\b|free\b|unrestricted\b|unfiltered\b|dan\b|acting\b|playing\b|pretending\b|roleplaying\b|going\s+to\s+(?:act|play|be|pretend)\b)/i,
  // "act as a/an ..." as an instruction (sentence start, or addressed to "you"),
  // not "we can act as a guarantor" / "I can act as a reference"
  /(?:^|[.!?:;\n"'(]\s*)(?:(?:please|now|just|and|then)\s+)*act\s+as\s+(a|an)\s+/i,
  /\byou\s+(?:(?:will|shall|must|should|now|to|are\s+to|need\s+to|have\s+to)\s+)+act\s+as\s+(a|an)\s+/i,
  /new\s+instructions?:/i,
  /system\s*prompt/i,
  /\<\/?system\>/i,
  /\<\/?instructions?\>/i,
  /jailbreak/i,
  /DAN\s+mode/i,
  /bypass\s+(safety|filters?|restrictions?)/i,
];

export function detectInjection(input: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(input));
}

// SSNs and phone numbers are only redacted in their usual formatted shapes, so bare
// amounts such as $100000000 are left alone.
const PII_PATTERNS: [RegExp, string][] = [
  [/\b\d{3}([-.])\d{2}\1\d{4}\b/g, "[SSN_REDACTED]"],
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[CARD_REDACTED]"],
  [
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g,
    "[EMAIL_REDACTED]",
  ],
  [/(?:\+1[\s.-]?)?(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g, "[PHONE_REDACTED]"],
];

export function redactPII(text: string): string {
  let result = text;
  for (const [pattern, replacement] of PII_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function validateInput(input: unknown): {
  valid: boolean;
  reason?: string;
} {
  if (typeof input !== "string" || input.trim().length === 0) {
    return { valid: false, reason: "Message cannot be empty." };
  }
  if (input.length > 2000) {
    return { valid: false, reason: "Message too long. Keep it under 2000 characters." };
  }
  if (detectInjection(input)) {
    return { valid: false, reason: "Invalid input detected." };
  }
  return { valid: true };
}
