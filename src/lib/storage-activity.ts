export type StorageActivityRow = {
  quantity?: number | string | null;
  capacity?: number | string | null;
  activity_status?: string | null;
  loading_qty_qtl?: number | string | null;
  drying_status?: string | null;
  drying_qty?: number | string | null;
  unloading_qty?: number | string | null;
};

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
