/**
 * Client packs: the visible half. Ids, titles and the brief the user reads. Client-safe.
 *
 * Each pack is a client conversation written from the professional's side: the user's role,
 * a fictional client (name, role and organisation), the situation and the user's goal. The
 * client's hidden brief (real concern, limits, objections and what would move them) and the
 * profile revealed after the review live in lib/server/packs.ts and never reach the browser.
 * The route resolves a pack by id, like strategies.
 *
 * Every name and organisation here is invented. No real companies, people or regulated
 * products.
 */

export interface ClientPack {
  id: string;
  /** Short title for the setup list and history. */
  title: string;
  /** One line under the title on setup. */
  stake: string;
  /** Who the user is in this conversation. */
  userRole: string;
  /** The fictional client's name. */
  clientName: string;
  /** The client's role and organisation. */
  clientRole: string;
  /** What has happened, from the user's side. */
  situation: string;
  /** What the user is trying to achieve. */
  goal: string;
}

export const CLIENT_PACKS: readonly ClientPack[] = [
  {
    id: "renewal-price-rise",
    title: "Renewal with a price rise",
    stake: "Their contract renews at 9% more. They use it daily.",
    userRole: "the account manager for a workflow software company",
    clientName: "Morgan Hale",
    clientRole: "Operations Director, Fernbrook Logistics",
    situation:
      "Fernbrook's annual subscription is $84,000 and renews in 30 days. The new list price is 9% higher, $91,560. Their usage is up 30% this year and two teams depend on it every day. Morgan has asked for a call about the renewal.",
    goal: "Renew at the new price, or keep most of the increase in exchange for something you can give.",
  },
  {
    id: "fee-objection",
    title: "“You’re too expensive”",
    stake: "Your $48K proposal against a $20K freelancer quote.",
    userRole: "a partner at a small brand and design studio",
    clientName: "Jordan Reyes",
    clientRole: "Head of Marketing, Tallis Foods",
    situation:
      "You proposed $48,000 for a 12-week brand refresh: research, identity, guidelines and launch assets. Jordan liked the proposal but has a freelancer's quote for $20,000 and says your fee is hard to justify.",
    goal: "Hold the value of the work. Adjust scope if needed, but do not discount without a reason.",
  },
  {
    id: "discount-at-signing",
    title: "Discount request at signing",
    stake: "Terms agreed, then 12% off asked at the last step.",
    userRole: "the sales lead at a facilities services company",
    clientName: "Alex Brennan",
    clientRole: "Procurement Manager, Merrow Retail Group",
    situation:
      "After two months of talks you agreed a three-year cleaning and maintenance contract for Merrow's 14 stores at $15,000 a month. The contract is ready to sign. Alex now asks for 12% off “to get it over the line”.",
    goal: "Close the contract without giving an unconditional discount.",
  },
  {
    id: "service-recovery",
    title: "Service recovery after a missed deadline",
    stake: "Go-live slipped two weeks. Their launch moved with it.",
    userRole: "the project lead at a software agency",
    clientName: "Sam Okafor",
    clientRole: "Head of Operations, Kestrel Home Furnishings",
    situation:
      "Your team delivered Kestrel's new online ordering system two weeks late. Part of the delay came from their late product content, most of it from your testing. Their launch campaign had to move. Sam asked for a call and is not happy.",
    goal: "Keep the account and agree a recovery plan, without a blanket refund.",
  },
  {
    id: "qbr-discovery",
    title: "Discovery in a quarterly review",
    stake: "One region uses your product. Is there more?",
    userRole: "the customer success manager at a reporting software company",
    clientName: "Casey Lindqvist",
    clientRole: "VP Finance, Oakline Property Management",
    situation:
      "This is Oakline's quarterly review. Their northern region uses your reporting module; the other three regions do not. You suspect there is a wider need but you do not know their priorities for next year.",
    goal: "Understand what matters to Casey this year, find out whether a wider rollout would help, and agree a next step.",
  },
  {
    id: "scope-creep",
    title: "Scope creep request mid-project",
    stake: "A “small” client portal, six weeks into a fixed price.",
    userRole: "the delivery manager at a web development agency",
    clientName: "Riley Moreau",
    clientRole: "Product Owner, Calder & Wynn Architects",
    situation:
      "You are in week 6 of a 12-week, $120,000 fixed-price website project. Riley asks you to add a client portal “since you’re building the site anyway” and calls it small. Your team estimates three extra weeks of work.",
    goal: "Keep the relationship and the project margin: a change request, a trade-off or a second phase.",
  },
];

export function getPackById(id: unknown): ClientPack | undefined {
  if (typeof id !== "string") return undefined;
  return CLIENT_PACKS.find((p) => p.id === id);
}

/**
 * The pack's brief as one paragraph from the user's side: shown on setup and pinned in the
 * chat, and the scenario text the server builds its prompts from (the server rebuilds it from
 * the id; the browser never sends it for a pack). In a pack the client opens the conversation.
 */
export function packBriefing(pack: ClientPack): string {
  return `You're ${pack.userRole}. ${pack.situation} Your goal: ${pack.goal} ${pack.clientName.split(" ")[0]} speaks first.`;
}

/** How the client is named on chat bubbles (the monogram takes the name's initials). */
export function packCounterpartLabel(pack: ClientPack): string {
  return `${pack.clientName} · ${pack.clientRole.split(",")[0]}`;
}
