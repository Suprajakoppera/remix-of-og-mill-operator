import { describe, expect, it } from "vitest";
import { getBatchStatusMeta } from "@/lib/batch-status";

const done = { unload_started_at: "2026-12-19T16:15:20Z", unload_completed_at: "2026-12-19T16:17:27Z" };

describe("paddy batch status", () => {
  it("does not say Unloading once the unload is finished, even when partly issued to production", () => {
    const meta = getBatchStatusMeta({
      status: "in_production",
      storage_choice: "stored",
      remaining_qtl: 500,
      net_quantity_qtl: 1000,
      paddy_intakes: [done],
    });
    expect(meta.label).toBe("Partly Issued");
  });

  it("says Unloading only while a truck is being unloaded", () => {
    expect(
      getBatchStatusMeta({
        status: "available",
        remaining_qtl: 1000,
        net_quantity_qtl: 1000,
        paddy_intakes: [{ unload_started_at: "2026-12-19T16:15:20Z", unload_completed_at: null }],
      }).label,
    ).toBe("Unloading");
  });

  it("says Unloading Pending before the unload starts", () => {
    expect(
      getBatchStatusMeta({
        status: "available",
        remaining_qtl: 1000,
        net_quantity_qtl: 1000,
        paddy_intakes: [{ unload_started_at: null, unload_completed_at: null }],
      }).label,
    ).toBe("Unloading Pending");
  });

  it("says Unloading Completed for an unloaded batch that has not been issued", () => {
    expect(
      getBatchStatusMeta({ status: "available", remaining_qtl: 1000, net_quantity_qtl: 1000, paddy_intakes: [done] }).label,
    ).toBe("Unloading Completed");
  });

  it("says Completed once the whole batch is issued", () => {
    expect(
      getBatchStatusMeta({ status: "in_production", remaining_qtl: 0, net_quantity_qtl: 1000, paddy_intakes: [done] }).label,
    ).toBe("Completed");
  });
});
