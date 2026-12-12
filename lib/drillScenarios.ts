/**
 * Drill scenarios: one line from the other side, one reply, one grade.
 * - Personal: the original 4 types × 4 scenarios = 16 (salary, buying, leases, vendors).
 * - Client conversations: 7 types × 3 scenarios = 21, all on the side of a professional serving
 *   a client (renewals, fee pushback, discounts, service failures, account reviews, scope
 *   changes, new-business first calls). Fictional; no real companies.
 * Display data only; safe to import from client code. Grading criteria live in
 * lib/server/drillGrading.ts.
 */

import type { Mode } from "./modes";

export type DrillType =
  | "anchoring"
  | "countering"
  | "walking-away"
  | "reframing"
  | "discovery"
  | "listening"
  | "closing";

/** The four original drill types: the only ones Personal mode offers. */
export type PersonalDrillType = "anchoring" | "countering" | "walking-away" | "reframing";

/** Every drill type, in DRILL_TYPES order. */
export const ALL_DRILL_TYPES: readonly DrillType[] = [
  "anchoring",
  "countering",
  "walking-away",
  "reframing",
  "discovery",
  "listening",
  "closing",
];

/** The four Personal types, in their original order. Personal views never show the others. */
export const PERSONAL_DRILL_TYPES: readonly PersonalDrillType[] = ["anchoring", "countering", "walking-away", "reframing"];

export function isPersonalDrillType(value: unknown): value is PersonalDrillType {
  return typeof value === "string" && (PERSONAL_DRILL_TYPES as readonly string[]).includes(value);
}

/**
 * Client conversations: the seven types in the order a conversation runs (the rubric's order,
 * with walking away after positions). The picker groups client drills by these moments.
 */
export const CLIENT_DRILL_TYPES: readonly DrillType[] = [
  "discovery",
  "listening",
  "reframing",
  "countering",
  "anchoring",
  "walking-away",
  "closing",
];

export function isDrillType(value: unknown): value is DrillType {
  return typeof value === "string" && (ALL_DRILL_TYPES as readonly string[]).includes(value);
}

/** The drill types a mode offers, in its display order. */
export function drillTypesFor(mode: Mode): readonly DrillType[] {
  return mode === "client" ? CLIENT_DRILL_TYPES : PERSONAL_DRILL_TYPES;
}

export interface DrillScenario {
  id: string;
  type: DrillType;
  /** Client drills are set in client conversations; the original 16 are Personal. */
  mode: Mode;
  title: string;
  context: string;
  /** The other side's line: the opponent (Personal) or the client (Client conversations). */
  opponentStatement: string;
  batna?: string;
}

/**
 * Drill types. `label` is the skill (history, the skill radar); the client picker leads with
 * `moment`, the moment in a conversation the drill practises, and `momentLine`. `code` is the
 * Personal picker's number; the client picker numbers its seven moments in its own order.
 */
export const DRILL_TYPES: {
  type: DrillType;
  label: string;
  description: string;
  moment: string;
  momentLine: string;
  code: string;
}[] = [
  {
    type: "anchoring",
    label: "Anchoring",
    description: "Set the opening frame",
    moment: "Stating your number",
    momentLine: "Say the figure and the reason, then stop.",
    code: "01",
  },
  {
    type: "countering",
    label: "Countering",
    description: "Push back on a tough offer",
    moment: "Answering a number that doesn\u2019t work",
    momentLine: "Hold your value before you move.",
    code: "02",
  },
  {
    type: "walking-away",
    label: "Walking Away",
    description: "Know when to leave",
    moment: "Saying no",
    momentLine: "Decline a bad deal and keep the door open.",
    code: "03",
  },
  {
    type: "reframing",
    label: "Reframing",
    description: "Shift the conversation",
    moment: "Moving the talk off price",
    momentLine: "Bring in what the deal is really about.",
    code: "04",
  },
  {
    type: "discovery",
    label: "Discovery",
    description: "Ask before you pitch",
    moment: "Opening with a question",
    momentLine: "Ask about their situation before you pitch.",
    code: "05",
  },
  {
    type: "listening",
    label: "Listening",
    description: "Show you heard them",
    moment: "Showing you heard them",
    momentLine: "Say back what they said before you answer.",
    code: "06",
  },
  {
    type: "closing",
    label: "Closing",
    description: "End with a next step",
    moment: "Ending with a next step",
    momentLine: "Name what happens next, who does it and by when.",
    code: "07",
  },
];

export const DRILL_SCENARIOS: DrillScenario[] = [
  // ── ANCHORING (4) ──
  {
    id: "anchoring-1",
    type: "anchoring",
    mode: "personal",
    title: "Salary Negotiation Opening",
    context: "You've been offered a senior product manager role at a mid-size tech company. The recruiter asked what compensation you're looking for. Market rate for this role is $160K–$195K. You have 8 years of experience.",
    opponentStatement: "We're really excited to move forward. What kind of compensation are you targeting?",
  },
  {
    id: "anchoring-2",
    type: "anchoring",
    mode: "personal",
    title: "Freelance Project Pricing",
    context: "A startup wants you to redesign their entire e-commerce platform. The project will take roughly 3 months. You typically charge $120–$150/hour for this type of work. They haven't mentioned budget yet.",
    opponentStatement: "We love your portfolio. What would a project like this cost us?",
  },
  {
    id: "anchoring-3",
    type: "anchoring",
    mode: "personal",
    title: "Used Car Purchase",
    context: "You're buying a 3-year-old sedan listed at $28,500. Similar models in the area sell for $24K–$27K. The car has minor cosmetic wear and slightly above-average mileage. The seller seems motivated.",
    opponentStatement: "So, what are you thinking? Make me an offer.",
  },
  {
    id: "anchoring-4",
    type: "anchoring",
    mode: "personal",
    title: "Vendor Partnership Terms",
    context: "Your company wants to license a data analytics tool for 200 seats. The vendor's list price is $80/seat/month. You know competitors charge $50–$65 for comparable features. This is a first conversation about pricing.",
    opponentStatement: "We'd love to work with your team. What kind of pricing structure works for you?",
  },

  // ── COUNTERING (4) ──
  {
    id: "countering-1",
    type: "countering",
    mode: "personal",
    title: "Lowball Salary Offer",
    context: "You're negotiating a software engineering offer. You asked for $180K. The market range is $165K–$190K. The hiring manager just came back with a number well below your ask.",
    opponentStatement: "We can offer $148K. That's at the top of our approved band for this level, and we think the equity package makes up the difference.",
  },
  {
    id: "countering-2",
    type: "countering",
    mode: "personal",
    title: "Client Cutting Scope and Budget",
    context: "You quoted $45K for a 3-month branding project. The client loved the proposal but is now trying to slash the budget while keeping most deliverables.",
    opponentStatement: "We can only do $28K. But we still need the brand identity, website copy, and social templates. Can you make it work?",
  },
  {
    id: "countering-3",
    type: "countering",
    mode: "personal",
    title: "Lease Renewal Pressure",
    context: "Your office lease is up for renewal. You currently pay $42/sqft. The landlord is pushing a steep increase, citing market conditions. Comparable spaces nearby are $40–$46/sqft.",
    opponentStatement: "Given current market rates, we need to move to $52 per square foot. This is non-negotiable — we have other tenants interested in the space.",
  },
  {
    id: "countering-4",
    type: "countering",
    mode: "personal",
    title: "Supplier Price Hike",
    context: "Your main packaging supplier just announced a 25% price increase effective next quarter. You've been a customer for 4 years and order $200K+ annually. Switching suppliers would take 2–3 months.",
    opponentStatement: "Raw material costs are up across the board. The new pricing is $3.80 per unit, up from $3.05. This applies to all customers — no exceptions.",
  },

  // ── WALKING AWAY (4) ──
  {
    id: "walking-away-1",
    type: "walking-away",
    mode: "personal",
    title: "Below-Market Job Offer",
    context: "You've been interviewing for a marketing director role. After three rounds, they finally made an offer. You have another offer in hand that's significantly better.",
    opponentStatement: "We'd like to offer you $105K with standard benefits. We think you'd be a great fit and hope you can start in two weeks.",
    batna: "You have a competing offer at $135K with better benefits and a signing bonus.",
  },
  {
    id: "walking-away-2",
    type: "walking-away",
    mode: "personal",
    title: "Bad Real Estate Deal",
    context: "You're buying a condo and have been negotiating for two weeks. The seller keeps adding conditions — no inspection contingency, accelerated closing, covering their transfer taxes.",
    opponentStatement: "Final offer: $415K, as-is, no inspection, you cover closing costs. We need an answer by tomorrow or we go with the other buyer.",
    batna: "You have two other properties you like at $390K–$400K that come with standard contingencies and no pressure tactics.",
  },
  {
    id: "walking-away-3",
    type: "walking-away",
    mode: "personal",
    title: "Exploitative Client Contract",
    context: "A new client wants to hire you for ongoing consulting. The retainer terms they proposed include unlimited revisions, IP assignment of all work, and a 90-day payment term.",
    opponentStatement: "We love your work. Here's our standard contract — $4,000/month retainer, all deliverables become our IP, unlimited revisions, net-90 payment. Everyone signs this version.",
    batna: "You have two other clients offering $5K–$6K/month retainers with standard 30-day payment and reasonable revision limits.",
  },
  {
    id: "walking-away-4",
    type: "walking-away",
    mode: "personal",
    title: "Partnership Deal Gone Sideways",
    context: "You've been negotiating a revenue-share partnership with a larger company. Over three meetings, they've steadily reduced your share and added exclusivity requirements that would block you from other deals.",
    opponentStatement: "Here's where we've landed: 12% revenue share, exclusive partnership for 24 months, and we retain the right to sublicense your content. This is our final position.",
    batna: "You can launch independently with your existing audience and keep 100% of revenue. A smaller partner has offered 30% share with no exclusivity.",
  },

  // ── REFRAMING (4) ──
  {
    id: "reframing-1",
    type: "reframing",
    mode: "personal",
    title: "Price-Fixated Client",
    context: "You run a web development agency. A potential client keeps comparing your $35K quote to a $12K quote from an offshore team. Your track record includes 40% average conversion lift for similar projects.",
    opponentStatement: "I've got another team that can do this for $12K. Why should I pay almost triple for the same website?",
  },
  {
    id: "reframing-2",
    type: "reframing",
    mode: "personal",
    title: "Salary Stuck on Numbers",
    context: "You're negotiating a job offer. The hiring manager won't budge on base salary ($140K, you wanted $155K). There may be flexibility in other areas — title, equity, remote work, PTO, learning budget.",
    opponentStatement: "Look, $140K is the absolute ceiling for this band. I've already pushed finance as far as they'll go on base. Take it or leave it.",
  },
  {
    id: "reframing-3",
    type: "reframing",
    mode: "personal",
    title: "Vendor Focused Only on Unit Price",
    context: "You're a procurement manager negotiating with a software vendor. They keep quoting per-seat pricing. Your real concerns are implementation support, data migration, and contract flexibility.",
    opponentStatement: "We're already at $62 per seat, which is 15% below our standard rate. I really can't go lower than that. The per-seat cost is extremely competitive.",
  },
  {
    id: "reframing-4",
    type: "reframing",
    mode: "personal",
    title: "Landlord Only Talks Rent",
    context: "You're negotiating a commercial lease renewal. The landlord only wants to discuss monthly rent, but you care about lease length flexibility, build-out allowance, and signage rights that could drive foot traffic.",
    opponentStatement: "The rent is $4,200 per month, and that's already a fair deal for this neighborhood. I don't see why we're still talking about this.",
  },

  // ── CLIENT CONVERSATIONS (7 moments × 3) ──

  // Discovery: opening with a question
  {
    id: "client-discovery-1",
    type: "discovery",
    mode: "client",
    title: "New-Business First Call",
    context: "You run a small IT support firm. The practice manager at a 40-person architecture studio booked a call after their file server went down twice last month. You know nothing else about them yet.",
    opponentStatement: "Our last provider was useless. So what do you offer, and what does it cost?",
  },
  {
    id: "client-discovery-2",
    type: "discovery",
    mode: "client",
    title: "Quarterly Account Review",
    context: "You manage the cleaning contract for a logistics company's three warehouses. The quarterly review has gone well so far. Their operations lead mentions growth plans.",
    opponentStatement: "We're opening a fourth site in the spring. Not sure yet how we'll handle cleaning there.",
  },
  {
    id: "client-discovery-3",
    type: "discovery",
    mode: "client",
    title: "Renewal With a Quiet Client",
    context: "You look after an online furniture retailer's subscription to your email marketing platform. Their usage has dropped 40% in six months and renewal is in 60 days.",
    opponentStatement: "Renewal's coming up, I know. Honestly, we've been busy with other things.",
  },

  // Listening: showing you heard them
  {
    id: "client-listening-1",
    type: "listening",
    mode: "client",
    title: "Late Delivery Before an Event",
    context: "Your print and design studio delivered a client's event brochures two days late. The event went ahead without them. Their marketing manager has called you.",
    opponentStatement: "We had 300 guests and nothing to hand them. I had to explain that to my CEO.",
  },
  {
    id: "client-listening-2",
    type: "listening",
    mode: "client",
    title: "Invoice Nobody Can Explain",
    context: "Your web agency runs a monthly retainer for a regional chain of gyms. Their head of marketing has asked for a call about the latest invoice.",
    opponentStatement: "Every month I get an invoice and I can't tell what we actually got for it. The board keeps asking me.",
  },
  {
    id: "client-listening-3",
    type: "listening",
    mode: "client",
    title: "Feature Request Mid-Project",
    context: "You're halfway through building a booking app for a chain of climbing gyms, on a fixed scope and budget. Their marketing lead wants to add a loyalty feature.",
    opponentStatement: "Our members keep asking for rewards, and our biggest competitor just launched one. We can't go live without it.",
  },

  // Reframing: moving the talk off price
  {
    id: "client-reframing-1",
    type: "reframing",
    mode: "client",
    title: "“You're Too Expensive”",
    context: "You sell staff-scheduling software at $9 per employee per month to a 200-person hotel group. In the demo their operations director said managers spend 6 hours a week on rotas and overtime ran 12% over budget last year.",
    opponentStatement: "Another vendor quoted us $5 a head. Why would we pay almost double?",
  },
  {
    id: "client-reframing-2",
    type: "reframing",
    mode: "client",
    title: "Renewal With a Price Rise",
    context: "Your managed IT service renews at $4,800 a month, up from $4,400. This year you cut the client's average ticket time from 2 days to 4 hours, and they had no unplanned downtime.",
    opponentStatement: "Nine percent is a lot. Everything else we buy went up three.",
  },
  {
    id: "client-reframing-3",
    type: "reframing",
    mode: "client",
    title: "Discount Request at Signing",
    context: "Your training firm quoted $18,000 for a six-month coaching programme for 12 new sales reps. In discovery the sales director said new reps take 9 months to reach target.",
    opponentStatement: "We're ready to sign today if you take 20% off.",
  },

  // Countering: answering a number that doesn't work (objection handling)
  {
    id: "client-countering-1",
    type: "countering",
    mode: "client",
    title: "Over Budget on the Proposal",
    context: "Your marketing agency has proposed a $12,000 monthly retainer to a regional chain of garden centres. Their owner liked the plan in the pitch meeting.",
    opponentStatement: "Honestly, that's more than we budgeted. I'm not sure we can make it work.",
  },
  {
    id: "client-countering-2",
    type: "countering",
    mode: "client",
    title: "A Cheaper Competing Bid",
    context: "Your catering company bid $38 a head for a 400-person annual conference. Your bid includes staffing, dietary options and setup. You don't know what the other bid includes.",
    opponentStatement: "The other caterer came in at $31 a head. Can you match it?",
  },
  {
    id: "client-countering-3",
    type: "countering",
    mode: "client",
    title: "Tender Threat at Renewal",
    context: "You manage a $60,000-a-year translation contract for a software company. Two jobs this year were delivered late. Renewal is next month.",
    opponentStatement: "Your turnaround slipped twice this year. Why shouldn't we put this out to tender?",
  },

  // Anchoring: stating your number
  {
    id: "client-anchoring-1",
    type: "anchoring",
    mode: "client",
    title: "Ballpark on a New Project",
    context: "Your web agency has scoped a site rebuild for a regional chain of veterinary clinics: about 10 weeks of work. Projects like it have cost your clients $45,000 to $55,000.",
    opponentStatement: "Before we go any further, give me a ballpark. What are we looking at?",
  },
  {
    id: "client-anchoring-2",
    type: "anchoring",
    mode: "client",
    title: "Stating the Renewal Price",
    context: "Your cloud backup service is moving a 150-seat client from $14 to $16 per seat a month at renewal. Storage costs and support hours both went up this year.",
    opponentStatement: "So what's the renewal number going to be this year?",
  },
  {
    id: "client-anchoring-3",
    type: "anchoring",
    mode: "client",
    title: "Pricing a Scope Change",
    context: "Mid-project on a mobile app, the client asks for a link to their stock system. Your team estimates three weeks of work, about $21,000 at your rates.",
    opponentStatement: "This is a small addition, right? Can you just fold it in?",
  },

  // Walking away: saying no
  {
    id: "client-walking-away-1",
    type: "walking-away",
    mode: "client",
    title: "Discount Below Cost",
    context: "Your video studio quoted $48,000 for a 12-video series. Delivering it costs you about $38,000. The prospect's marketing director has come back with a final number.",
    opponentStatement: "Our final offer is $36,000 for all twelve. Take it or we go elsewhere.",
    batna: "Your studio is 80% booked for the quarter, and two other enquiries would pay your full rate.",
  },
  {
    id: "client-walking-away-2",
    type: "walking-away",
    mode: "client",
    title: "Unlimited Revisions and All the Risk",
    context: "Your events agency is close to signing a large annual conference. The client's procurement lead has sent back your contract with two changes.",
    opponentStatement: "We need unlimited revisions, and you carry the venue cancellation risk. Everyone we work with agrees to that.",
    batna: "Your other clients accept two revision rounds and hold their own venue risk. Without this account your year is still fully covered.",
  },
  {
    id: "client-walking-away-3",
    type: "walking-away",
    mode: "client",
    title: "Renewal Squeeze",
    context: "You hold a $120,000-a-year facilities maintenance contract with an office group. At renewal their procurement team wants a 25% cut and 90-day payment terms.",
    opponentStatement: "Twenty-five percent off and ninety-day terms, or we move to the cheaper bidder. Decide by Friday.",
    batna: "At a 25% cut the contract loses money. Two new contracts starting next quarter would fill the same crew's time.",
  },

  // Closing: ending with a next step
  {
    id: "client-closing-1",
    type: "closing",
    mode: "client",
    title: "End of a Good First Call",
    context: "You've had a useful first call with the head of operations at a regional bakery chain about your stock-management software. They described their waste problem in detail.",
    opponentStatement: "This has been really helpful. Let's stay in touch.",
  },
  {
    id: "client-closing-2",
    type: "closing",
    mode: "client",
    title: "After Fixing a Complaint",
    context: "Your cleaning firm missed two scheduled office cleans. On this call you have agreed a credit on the next invoice and a new site supervisor.",
    opponentStatement: "Okay. I appreciate you sorting it out. Let's see how it goes.",
  },
  {
    id: "client-closing-3",
    type: "closing",
    mode: "client",
    title: "Agreed in Principle",
    context: "Your consultancy's $24,000 proposal for a warehouse layout review went down well with the client's operations director.",
    opponentStatement: "I think we're broadly happy with this. I'll need to run it past finance.",
  },
];

/** The scenarios a mode offers. */
export function drillScenariosFor(mode: Mode): DrillScenario[] {
  return DRILL_SCENARIOS.filter((s) => s.mode === mode);
}

/**
 * A random scenario of a drill type within a mode (Personal by default), optionally excluding
 * a scenario id. A type the mode does not offer falls back to that mode's first type.
 */
export function getRandomDrillScenario(type: DrillType, excludeId?: string, mode: Mode = "personal"): DrillScenario {
  const inMode = drillScenariosFor(mode);
  const ofType = inMode.filter((s) => s.type === type);
  const allOfType = ofType.length > 0 ? ofType : inMode.filter((s) => s.type === drillTypesFor(mode)[0]);
  const candidates = allOfType.filter((s) => s.id !== excludeId);
  const pool = candidates.length > 0 ? candidates : allOfType;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** A scenario by id, if it exists. */
export function getDrillScenarioById(id: unknown): DrillScenario | undefined {
  return typeof id === "string" ? DRILL_SCENARIOS.find((s) => s.id === id) : undefined;
}
