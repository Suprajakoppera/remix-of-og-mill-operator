import { describe, expect, it } from "vitest";
import { pendingUnloadPrefill } from "@/lib/intake-deduction";

describe("pending unload deduction prefill", () => {
  it("takes 2% of a 10,000 qtl net quantity as 200 qtl", () => {
    const result = pendingUnloadPrefill({ grossTon: 1000, tareTon: 0, deductionTon: 0, deductionPct: 2 });
    expect(result.deductionQtl).toBe(200);
    expect(result.deductionPct).toBe(2);
  });

  it("applies the percentage after tare is removed", () => {
    const result = pendingUnloadPrefill({ grossTon: 1000, tareTon: 100, deductionTon: 0, deductionPct: 2 });
    expect(result.tareQtl).toBe(1000);
    expect(result.deductionQtl).toBe(180);
  });

  it("converts a saved deduction quantity to quintals when no percentage was entered", () => {
    const result = pendingUnloadPrefill({ grossTon: 1000, tareTon: 0, deductionTon: 5, deductionPct: null });
    expect(result.deductionQtl).toBe(50);
    expect(result.deductionPct).toBe(0.5);
  });
});

import { parseRate, unloadAmount } from "@/lib/intake-deduction";

describe("unload amount", () => {
  it("is the payable quantity times the rate per quintal", () => {
    expect(unloadAmount(2500, "2200")).toBe(5500000);
  });
  it("stays blank while no rate is entered", () => {
    expect(unloadAmount(2500, "")).toBeNull();
    expect(parseRate("")).toBeNull();
    expect(parseRate("0")).toBeNull();
  });
});
