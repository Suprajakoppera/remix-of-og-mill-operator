/** Trucks and truck owners the mill has already seen, for the suggestion lists in Paddy Intake. */
export type TruckEntry = {
  /** The truck owner's party id, or "" when the truck was entered without an owner. */
  id: string;
  truck_number: string;
  owner_name: string;
  owner_number: string;
};

type PartyRow = {
  id: string;
  name?: string | null;
  phone?: string | null;
  truck_number?: string | null;
  party_category?: string | null;
};

type IntakeRow = { truck_number?: string | null; truck_owner_party_id?: string | null };

export const normalizeTruckNumber = (value: string | null | undefined) =>
  (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Every truck number used on an earlier intake (newest first), then trucks saved on a person's
 * record, then truck owners without a truck. The owner may be saved as a supplier or customer:
 * the same person can own the paddy and the truck.
 */
export function buildTruckDirectory(parties: PartyRow[], intakes: IntakeRow[]): TruckEntry[] {
  const byId = new Map(parties.map((party) => [party.id, party]));
  const seenTrucks = new Set<string>();
  const ownersListed = new Set<string>();
  const out: TruckEntry[] = [];

  const push = (truckNumber: string, owner: PartyRow | undefined) => {
    const key = normalizeTruckNumber(truckNumber);
    if (!key || seenTrucks.has(key)) return;
    seenTrucks.add(key);
    if (owner) ownersListed.add(owner.id);
    out.push({
      id: owner?.id ?? "",
      truck_number: truckNumber.trim(),
      owner_name: owner?.name ?? "",
      owner_number: owner?.phone ?? "",
    });
  };

  for (const intake of intakes) {
    push(intake.truck_number ?? "", byId.get(intake.truck_owner_party_id ?? ""));
  }
  for (const party of parties) {
    push(party.truck_number ?? "", party);
  }
  for (const party of parties) {
    if (party.party_category !== "truck_owner" || ownersListed.has(party.id)) continue;
    out.push({
      id: party.id,
      truck_number: "",
      owner_name: party.name ?? "",
      owner_number: party.phone ?? "",
    });
  }
  return out;
}
