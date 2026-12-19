import { getAppLanguage, getIntlLocale } from "./language-settings";

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner / Admin",
  procurement_manager: "Procurement Manager",
  production_operator: "Production Operator",
  sales_executive: "Sales Executive",
  accounts: "Accounts",
};

export const ALL_ROLES = [
  "owner",
  "procurement_manager",
  "production_operator",
  "sales_executive",
  "accounts",
] as const;

export type AppRole = (typeof ALL_ROLES)[number];

export const SIGNUP_ROLES: AppRole[] = [
  "procurement_manager",
  "production_operator",
  "sales_executive",
  "accounts",
];

export const ROLE_HOME: Record<AppRole, string> = {
  owner: "/dashboard",
  procurement_manager: "/intake",
  production_operator: "/production",
  sales_executive: "/sales",
  accounts: "/accountant-batches",
};

export const ROLE_TAGLINE: Record<AppRole, string> = {
  owner: "Full access — dashboards, users, every module.",
  procurement_manager: "Weigh trucks, create paddy batches, link suppliers and rates.",
  production_operator: "Record milling runs and recovery.",
  sales_executive: "Dispatch rice, byproducts and govt returns.",
  accounts: "Receipts, payments, expenses and cashbook.",
};

export function inr(n: number | string | null | undefined): string {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  if (!isFinite(v)) return "₹0";
  return new Intl.NumberFormat(getIntlLocale(), {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(v);
}

export function qtlToTon(n: number | string | null | undefined): number {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  return Number.isFinite(v) ? v : 0;
}

export function tonToQtl(n: number | string | null | undefined): number {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  return Number.isFinite(v) ? v : 0;
}

export function qtl(n: number | string | null | undefined, digits = 2): string {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  const unit = getAppLanguage() === "te" ? "క్వింటాళ్లు" : "qtl";
  if (!isFinite(v)) return `0 ${unit}`;
  return `${v.toLocaleString(getIntlLocale(), { maximumFractionDigits: digits })} ${unit}`;
}

export function ton(n: number | string | null | undefined, digits = 2): string {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  const unit = getAppLanguage() === "te" ? "టన్నులు" : "ton";
  if (!isFinite(v)) return `0 ${unit}`;
  return `${v.toLocaleString(getIntlLocale(), { maximumFractionDigits: digits })} ${unit}`;
}

export function fmtAmount(n: number | string | null | undefined, digits = 2): string {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  if (!isFinite(v)) return "0.00";
  return v.toLocaleString(getIntlLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatDurationHHMMSS(input: number | string | null | undefined): string {
  const raw = typeof input === "string" ? Number(input) : (input ?? 0);
  if (!Number.isFinite(raw) || raw < 0) return "00:00:00";
  const totalSeconds = Math.floor(raw);
  const hours = Math.floor(totalSeconds / 3600)
    .toString()
    .padStart(2, "0");
  const minutes = Math.floor((totalSeconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const seconds = Math.floor(totalSeconds % 60)
    .toString()
    .padStart(2, "0");

  return `${hours}:${minutes}:${seconds}`;
}

export function pct(n: number | string | null | undefined, digits = 2): string {
  const v = typeof n === "string" ? Number(n) : (n ?? 0);
  return `${v.toFixed(digits)}%`;
}

export function fmtDate(d: string | Date | number | null | undefined): string {
  if (d == null || d === "") return "—";
  const date = typeof d === "string" || typeof d === "number" ? new Date(d) : d;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(getIntlLocale(), {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

export function fmtDateTime(d: string | Date | number | null | undefined): string {
  if (d == null || d === "") return "—";
  const date = typeof d === "string" || typeof d === "number" ? new Date(d) : d;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "—";
  const datePart = date.toLocaleDateString(getIntlLocale(), {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
  const timePart = date.toLocaleString(getIntlLocale(), {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart} IST`;
}

export function sentenceCaseProcess(value: any): string {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!raw || raw === "—") return "—";
  switch (raw) {
    case "steam":
    case "steam rice":
    case "steam-rice":
      return "Steam rice";
    case "half boiled":
    case "half-boiled":
    case "halfboiled":
      return "Half boiled";
    case "double boiled":
    case "double-boiled":
    case "doubleboiled":
      return "Double boiled";
    case "boiled":
      return "Boiled";
    case "raw":
    case "raw rice":
    case "raw-rice":
    case "rawrice":
      return "Raw rice";
    default:
      // Title case fallback for unknown values
      return String(raw)
        .split(/[\s-_]+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
  }
}
