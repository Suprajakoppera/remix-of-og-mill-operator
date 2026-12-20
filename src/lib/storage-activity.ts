export type StorageActivityRow = {
  quantity?: number | string | null;
  capacity?: number | string | null;
  activity_status?: string | null;
  loading_qty_qtl?: number | string | null;
  drying_status?: string | null;
  drying_qty?: number | string | null;
  unloading_qty?: number | string | null;
};

export type DryerActivityDisplayStatus = {
  status: "Drying" | "Loading" | "Unloading" | "Holding" | "Empty";
  color: string;
};

export function getDryerActivityDisplayStatus(input: {
  isRunning: boolean;
  activityStatus?: string | null;
  hasActiveUnload: boolean;
  hasCurrentBatch: boolean;
  quantity: number | string | null | undefined;
}): DryerActivityDisplayStatus {
  if (input.isRunning) return { status: "Drying", color: "text-emerald-700" };

  const activityStatus = String(input.activityStatus ?? "").trim().toLowerCase();
  if (activityStatus === "loading") return { status: "Loading", color: "text-blue-700" };
  if (activityStatus === "unloading" || input.hasActiveUnload) {
    return { status: "Unloading", color: "text-orange-700" };
  }
  if (input.hasCurrentBatch && toStorageNumber(input.quantity) > 0) {
    return { status: "Holding", color: "text-blue-700" };
  }
  return { status: "Empty", color: "text-slate-700" };
}

export function isStorageLocationHolding(
  activity?: string | null,
  dryingStatus?: string | null,
): boolean {
  const currentActivity = String(activity ?? "")
    .trim()
    .toLowerCase();
  const currentDryingStatus = String(dryingStatus ?? "")
    .trim()
    .toLowerCase();
  return (currentActivity || currentDryingStatus || "holding") === "holding";
}

export function toStorageNumber(value: number | string | null | undefined): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

export function getPendingActivityQuantity(row?: StorageActivityRow | null): number {
  if (!row) return 0;

  const activityStatus = String(row.activity_status ?? "")
    .trim()
    .toLowerCase();
  const dryingStatus = String(row.drying_status ?? "")
    .trim()
    .toLowerCase();
  const loadingQty = toStorageNumber(row.loading_qty_qtl);
  const dryingQty = toStorageNumber(row.drying_qty);
  const unloadingQty = toStorageNumber(row.unloading_qty);

  if (activityStatus === "loading") return Math.max(0, loadingQty);
  if (activityStatus === "unloading") return Math.max(0, unloadingQty || loadingQty);

  if (dryingStatus === "loading" || dryingStatus === "unloading") {
    return Math.max(0, dryingQty);
  }

  const positiveCandidates = [loadingQty, dryingQty, unloadingQty].filter((value) => value > 0);
  return positiveCandidates.length ? Math.max(...positiveCandidates) : 0;
}

export function getTrueAvailableCapacity(row?: StorageActivityRow | null): number {
  if (!row || row.capacity == null) return 0;
  const capacity = toStorageNumber(row.capacity);
  const actualQty = toStorageNumber(row.quantity);
  const pendingQty = getPendingActivityQuantity(row);
  return Math.max(0, capacity - actualQty - pendingQty);
}

export type StatusTone = "ready" | "running" | "transferring" | "idle";

const MACHINE_TYPES = ["dryer", "cooker", "boiler"];

/**
 * The colour a card wears so its state reads at a glance:
 * running (drying / cooking / boiling), transferring (loading / unloading),
 * ready (a machine that is not busy, or a store holding stock), idle (an empty store).
 */
export function getStatusTone(input: {
  activity?: string | null;
  dryingStatus?: string | null;
  quantity: number | string | null | undefined;
  placeType?: string | null;
}): StatusTone {
  const phase = String(input.activity || input.dryingStatus || "")
    .trim()
    .toLowerCase();
  if (["drying", "cooking", "boiling", "steaming", "running"].includes(phase)) return "running";
  if (phase === "loading" || phase === "unloading") return "transferring";
  if (MACHINE_TYPES.includes(String(input.placeType ?? "").toLowerCase())) return "ready";
  return toStorageNumber(input.quantity) > 0 ? "ready" : "idle";
}

export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  ready: "border-2 border-emerald-400 bg-emerald-50",
  running: "border-2 border-amber-400 bg-amber-50",
  transferring: "border-2 border-blue-400 bg-blue-50",
  idle: "border-2 border-slate-300 bg-slate-50",
};
