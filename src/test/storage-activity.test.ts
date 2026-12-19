import { describe, expect, it } from "vitest";
import { getDryerActivityDisplayStatus } from "@/lib/storage-activity";

describe("dryer activity display status", () => {
  const base = {
    isRunning: false,
    hasActiveUnload: false,
    hasCurrentBatch: false,
    quantity: 0,
  };

  it("shows Loading during a pending transfer, even before stock arrives", () => {
    expect(getDryerActivityDisplayStatus({ ...base, activityStatus: " loading " }).status).toBe(
      "Loading",
    );
  });

  it("shows Unloading while an unload is pending", () => {
    expect(
      getDryerActivityDisplayStatus({ ...base, activityStatus: "unloading" }).status,
    ).toBe("Unloading");
  });

  it("keeps a running dryer labeled Drying", () => {
    expect(
      getDryerActivityDisplayStatus({ ...base, isRunning: true, activityStatus: "loading" }).status,
    ).toBe("Drying");
  });
});