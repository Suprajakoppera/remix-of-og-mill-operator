import { describe, expect, it } from "vitest";
import { processDoneText } from "@/components/batch-history";

describe("processDoneText", () => {
  it("lists only the steps that ran", () => {
    expect(processDoneText({ dry: 63, boil: 0, steam: 0 })).toBe("Dry 00:01:03");
    expect(processDoneText({ dry: 63, boil: 600, steam: 0 })).toBe("Dry 00:01:03 • Boil 00:10:00");
  });
  it("is empty when nothing has been dried or cooked", () => {
    expect(processDoneText({ dry: 0, boil: 0, steam: 0 })).toBe("");
  });
});
