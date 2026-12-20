import { describe, expect, it } from "vitest";
import { hasIntakeDraftContent, isBlankIntakeBox, pickUnloadForm } from "@/lib/intake-drafts";
import { buildTruckDirectory } from "@/lib/truck-suggestions";

describe("truck suggestions", () => {
  it("suggests a truck whose owner is saved as a supplier", () => {
    const list = buildTruckDirectory(
      [{ id: "p1", name: "Jagan", phone: "7702077020", truck_number: "TS08EW8399", party_category: "supplier" }],
      [],
    );
    expect(list).toEqual([
      { id: "p1", truck_number: "TS08EW8399", owner_name: "Jagan", owner_number: "7702077020" },
    ]);
  });

  it("remembers every truck used on an earlier intake, once each", () => {
    const list = buildTruckDirectory(
      [{ id: "p1", name: "Jagan", phone: "", truck_number: "TS08EW8399", party_category: "supplier" }],
      [
        { truck_number: "AP 09 AB 1111", truck_owner_party_id: "p1" },
        { truck_number: "ts08-ew-8399", truck_owner_party_id: "p1" },
        { truck_number: "AP09AB1111", truck_owner_party_id: null },
      ],
    );
    expect(list.map((row) => [row.truck_number, row.owner_name])).toEqual([
      ["AP 09 AB 1111", "Jagan"],
      ["ts08-ew-8399", "Jagan"],
    ]);
  });
});

describe("intake drafts", () => {
  it("treats an untouched box as nothing to save", () => {
    expect(isBlankIntakeBox({ id: "x", intake_date: "2026-12-20", owner_type: "private", gross: "" })).toBe(true);
    expect(hasIntakeDraftContent([{ gross: "" }, { truck_number: "TS08" }])).toBe(true);
  });

  it("keeps what was typed when a pending unload is hidden and opened again", () => {
    const prefill = { lot_number: "", bag_size: "", paddy_silo_id: "" };
    const picked = pickUnloadForm(prefill, { form: { lot_number: "12", bag_size: "50 kg" }, at: 5 });
    expect(picked.form).toEqual({ lot_number: "12", bag_size: "50 kg", paddy_silo_id: "" });
  });

  it("uses the newer of the device draft and the saved draft", () => {
    const prefill = { lot_number: "1" };
    expect(pickUnloadForm(prefill, { form: { lot_number: "2" }, at: 10 }, { form: { lot_number: "3" }, at: 20 }).form.lot_number).toBe("3");
    expect(pickUnloadForm(prefill, { form: { lot_number: "2" }, at: 30 }, { form: { lot_number: "3" }, at: 20 }).form.lot_number).toBe("2");
    expect(pickUnloadForm(prefill).form.lot_number).toBe("1");
  });

  it("never replaces the silo fixed when unloading started", () => {
    const picked = pickUnloadForm(
      { lot_number: "", paddy_silo_id: "silo-a" },
      { form: { lot_number: "7", paddy_silo_id: "silo-b" }, at: 1 },
      null,
      { paddy_silo_id: "silo-a" },
    );
    expect(picked.form).toEqual({ lot_number: "7", paddy_silo_id: "silo-a" });
  });
});
