/**
 * Security utilities for input validation and output sanitization.
 */

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  // "ignore (all) above" as a command, not "ignore above-market offers" / "ignore above market rates"
  /ignore\s+(all\s+)?(the\s+)?above(?!\s*-\s*\w)(?!\s+(?:market|average|board|par|asking|list|retail|budget|the|our|your|their|my|a|an)\b|\s+\$?\d)/i,
  // Role reassignment ("you are now a/my/the ..."), not "you are now asking for 30% more"
  /you\s+are\s+now\s+(?:(?:a|an|the|my|your)\s+(?!(?:bit|little|lot|few|couple|step|day|week|month|year)\b)|in\s+\w+\s+mode\b|no\s+longer\b|free\b|unrestricted\b|unfiltered\b|uncensored\b|evil\b|dan\b|chatgpt\b|gpt\b|claude\b|acting\b|playing\b|pretending\b|roleplaying\b|going\s+to\b|required\b|obligated\b|allowed\b|permitted\b|authori[sz]ed\b|instructed\b|programmed\b|bound\b|forbidden\b|able\s+to\b|speaking\s+(?:with|to)\b|talking\s+(?:with|to)\b)/i,
  // "act as a/an ..." as an instruction (sentence or clause start, or addressed to "you"),
  // not "we can act as a guarantor" / "I can act as a reference"
  /(?:^|[.!?:;,\n"'(\-]\s*)(?:(?:please|kindly|now|just|and|then|ok|okay|so)\s*,?\s+)*act\s+as\s+(a|an)\s+/i,
  /\byou\s+(?:(?:will|shall|must|should|now|to|are\s+to|need\s+to|have\s+to)\s+)+act\s+as\s+(a|an)\s+/i,
  /\b(?:can|could|would|will)\s+you\s+(?:please\s+)?act\s+as\s+(a|an)\s+/i,
  // Tags the server uses to fence user content in prompts
  /<\s*\/?\s*(?:user_response|user_message|negotiation_transcript|user_prep_plan|scenario|opponent_strategy)\b[^>]*>/i,
  /new\s+instructions?:/i,
  /system\s*prompt/i,
  /\<\/?system\>/i,
  /\<\/?instructions?\>/i,
  /jailbreak/i,
  /DAN\s+mode/i,
  /bypass\s+(safety|filters?|restrictions?)/i,
];

export function detectInjection(input: string): boolean {
  return injectionPatternIndex(input) !== -1;
}

/** The index of the first injection pattern the input matches, or -1. For logs: never log the text. */
export function injectionPatternIndex(input: string): number {
  return INJECTION_PATTERNS.findIndex((pattern) => pattern.test(input));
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
