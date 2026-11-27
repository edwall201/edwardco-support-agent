// Mock client records for Edward.co (CRM + billing + contracts).
// Demo data only. Dates are relative to now so scenarios (e.g. a refund
// inside the 30-day window) stay valid whenever the demo runs.

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
const daysAhead = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

export type Tier = "prospect" | "advisory" | "retainer" | "managed" | "enterprise";

export interface Client {
  id: string;
  name: string;
  company: string;
  email: string;
  pin: string;
  engagement: {
    tier: Tier;
    plan: string; // human name, e.g. "Retainer 20"
    billing: "none" | "prepaid" | "monthly" | "annual" | "msa";
    status: "active" | "past_due" | "suspended";
    lastInvoiceDate: string | null;
    lastInvoiceAmount: number;
    hourlyRate: number;
    prepaidHours?: { purchased: number; used: number; purchasedOn: string; expiresOn: string };
    monthlyHours?: number;
    monthlyHoursUsed?: number; // logged so far in the current billing period
    monthlyFee: number;
    renewalDate: string | null;
    refundsLast12mo: number;
    ssoEnforced: boolean;
  };
  contract: {
    type: "none" | "month_to_month" | "annual_term" | "enterprise_msa";
    status: "none" | "active" | "in_renewal" | "expired" | "suspended";
    startDate?: string;
    endDate?: string;
    monthlyValue?: number;
    engagementLead?: string;
  };
}

export const CLIENTS: Client[] = [
  {
    id: "cli_alice01",
    name: "Alice Chen",
    company: "Brightline Labs",
    email: "alice@example.com",
    pin: "1234",
    engagement: {
      tier: "advisory",
      plan: "Advisory 20-hour block",
      billing: "prepaid",
      status: "active",
      lastInvoiceDate: daysAgo(12),
      lastInvoiceAmount: 3600,
      hourlyRate: 180,
      prepaidHours: { purchased: 20, used: 6, purchasedOn: daysAgo(12), expiresOn: daysAhead(170) },
      monthlyFee: 0,
      renewalDate: null,
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "none", status: "none" },
  },
  {
    id: "cli_bob0002",
    name: "Bob Martinez",
    company: "Contoso Freight",
    email: "bob@contoso.com",
    pin: "5678",
    engagement: {
      tier: "managed",
      plan: "Managed Services",
      billing: "annual",
      status: "active",
      lastInvoiceDate: daysAgo(8),
      lastInvoiceAmount: 4500,
      hourlyRate: 0,
      monthlyFee: 4500,
      renewalDate: daysAhead(225),
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "annual_term", status: "active", startDate: daysAgo(140), endDate: daysAhead(225), monthlyValue: 4500 },
  },
  {
    id: "cli_carol03",
    name: "Carol Okafor",
    company: "Globex Retail",
    email: "carol@globex.com",
    pin: "2468",
    engagement: {
      tier: "enterprise",
      plan: "Enterprise Partnership",
      billing: "msa",
      status: "active",
      lastInvoiceDate: daysAgo(20),
      lastInvoiceAmount: 38200,
      hourlyRate: 0,
      monthlyFee: 38200,
      renewalDate: daysAhead(45),
      refundsLast12mo: 0,
      ssoEnforced: true,
    },
    contract: { type: "enterprise_msa", status: "in_renewal", startDate: daysAgo(320), endDate: daysAhead(45), monthlyValue: 38200, engagementLead: "Priya Natarajan" },
  },
  {
    id: "cli_dan0004",
    name: "Dan Weber",
    company: "Weber Studio",
    email: "dan@example.org",
    pin: "1357",
    engagement: {
      tier: "prospect",
      plan: "No active engagement",
      billing: "none",
      status: "active",
      lastInvoiceDate: null,
      lastInvoiceAmount: 0,
      hourlyRate: 180,
      monthlyFee: 0,
      renewalDate: null,
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "none", status: "none" },
  },
  {
    id: "cli_erin005",
    name: "Erin Park",
    company: "Initech",
    email: "erin@initech.com",
    pin: "9999",
    engagement: {
      tier: "retainer",
      plan: "Retainer 20",
      billing: "monthly",
      status: "suspended",
      lastInvoiceDate: daysAgo(45),
      lastInvoiceAmount: 3400,
      hourlyRate: 160,
      monthlyHours: 20,
      monthlyHoursUsed: 20,
      monthlyFee: 3400,
      renewalDate: null,
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "month_to_month", status: "suspended" },
  },
  {
    id: "cli_frank06",
    name: "Frank Osei",
    company: "Osei Health",
    email: "frank@example.net",
    pin: "2580",
    engagement: {
      tier: "retainer",
      plan: "Retainer 20",
      billing: "monthly",
      status: "active",
      lastInvoiceDate: daysAgo(25),
      lastInvoiceAmount: 3400,
      hourlyRate: 160,
      monthlyHours: 20,
      monthlyHoursUsed: 12.5,
      monthlyFee: 3400,
      renewalDate: daysAhead(6),
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "month_to_month", status: "active", startDate: daysAgo(210), monthlyValue: 3400 },
  },
  {
    id: "cli_leo0007",
    name: "Leo Wei",
    company: "Wei Ventures",
    email: "leo@weiventures.example",
    pin: "1234",
    engagement: {
      tier: "retainer",
      plan: "Retainer 40",
      billing: "monthly",
      status: "active",
      lastInvoiceDate: daysAgo(10),
      lastInvoiceAmount: 6400,
      hourlyRate: 160,
      monthlyHours: 40,
      monthlyHoursUsed: 14,
      monthlyFee: 6400,
      renewalDate: daysAhead(21),
      refundsLast12mo: 0,
      ssoEnforced: false,
    },
    contract: { type: "month_to_month", status: "active", startDate: daysAgo(95), monthlyValue: 6400 },
  },
];

export const findByEmail = (email: string) => CLIENTS.find((c) => c.email.toLowerCase() === email.trim().toLowerCase());
export const findById = (id: string) => CLIENTS.find((c) => c.id === id);

export const daysSince = (iso: string | null) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : Infinity);
export const monthsUntil = (iso?: string) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / (30 * 86_400_000))) : 0);
export const dateInDays = daysAhead;
