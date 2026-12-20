/** Saved drafts for Paddy Intake: one per user for New Paddy Intake, one per truck for Pending Unloads. */

export const newIntakeDraftKey = (userId: string) => `new:${userId}`;
export const unloadDraftKey = (intakeId: string) => `unload:${intakeId}`;

const CONTENT_FIELDS = [
  "truck_number",
  "truck_owner_name",
  "truck_owner_number",
  "owner_name",
  "owner_contact_no",
  "truck_sheet_number",
  "govt_centre_id",
  "variety",
  "gross",
  "moisture",
  "deduction_pct",
  "purchase_rate_qtl",
  "remarks",
] as const;

/** A New Paddy Intake box nobody has typed into yet. */
export function isBlankIntakeBox(box: Record<string, unknown> | null | undefined): boolean {
  if (!box) return true;
  return CONTENT_FIELDS.every((field) => String(box[field] ?? "").trim() === "");
}

export function hasIntakeDraftContent(boxes: unknown): boolean {
  return Array.isArray(boxes) && boxes.some((box) => !isBlankIntakeBox(box));
}

export type UnloadDraft<T> = { form: T; at: number };

/**
 * The form to show when a pending unload is opened: what the truck's record says, with the newer
 * of the draft kept on this device and the draft saved to the mill laid over it. `locked` holds
 * what was already fixed when unloading started (silo, batti) and always wins when filled in.
 */
export function pickUnloadForm<T extends Record<string, unknown>>(
  prefill: T,
  local?: UnloadDraft<Partial<T>> | null,
  cloud?: UnloadDraft<Partial<T>> | null,
  locked?: Partial<T>,
): UnloadDraft<T> {
  const usable = (draft?: UnloadDraft<Partial<T>> | null) =>
    draft && draft.form && typeof draft.form === "object" ? draft : null;
  const l = usable(local);
  const c = usable(cloud);
  const chosen = l && c ? (c.at > l.at ? c : l) : (l ?? c);
  const form: Record<string, unknown> = { ...prefill, ...(chosen?.form ?? {}) };
  for (const [key, value] of Object.entries(locked ?? {})) {
    if (value !== "" && value != null) form[key] = value;
  }
  return { form: form as T, at: chosen?.at ?? 0 };
}
