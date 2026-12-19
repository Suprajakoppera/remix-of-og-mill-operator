import { createContext, useCallback, useContext } from "react";

/** Cookers steam, boilers boil; both run through the same steps and screens. */
export type CookerEquipment = "cooker" | "boiler";

/** What a run on this equipment is recorded as. */
export function equipmentProcessDone(equipment: CookerEquipment): "steam" | "boiled" {
  return equipment === "boiler" ? "boiled" : "steam";
}

export function isCookerLikeType(type: unknown): boolean {
  return type === "cooker" || type === "boiler";
}

const BOILER_WORDS: Array<[RegExp, string]> = [
  [/COOKERS/g, "BOILERS"],
  [/COOKER/g, "BOILER"],
  [/COOKING/g, "BOILING"],
  [/COOKED/g, "BOILED"],
  [/COOK/g, "BOIL"],
  [/Cookers/g, "Boilers"],
  [/Cooker/g, "Boiler"],
  [/Cooking/g, "Boiling"],
  [/Cooked/g, "Boiled"],
  [/Cook/g, "Boil"],
  [/cookers/g, "boilers"],
  [/cooker/g, "boiler"],
  [/cooking/g, "boiling"],
  [/cooked/g, "boiled"],
  [/\bcook\b/g, "boil"],
];

/** Rewords cooker screen text for a boiler: "Issue to Cooker" becomes "Issue to Boiler". */
export function equipmentWords(equipment: CookerEquipment, text: string): string {
  if (equipment !== "boiler") return text;
  return BOILER_WORDS.reduce((result, [pattern, word]) => result.replace(pattern, word), text);
}

export const CookerEquipmentContext = createContext<CookerEquipment>("cooker");

export function useEquipmentWords() {
  const equipment = useContext(CookerEquipmentContext);
  return useCallback((text: string) => equipmentWords(equipment, text), [equipment]);
}
