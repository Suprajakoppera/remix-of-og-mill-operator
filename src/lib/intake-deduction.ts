/**
 * Prefill values for the pending-unload form. Weights are stored in tons and
 * the form works in quintals (1 ton = 10 qtl). The deduction is a percentage
 * of the net quantity (gross minus tare).
 */
export function pendingUnloadPrefill(input: {
  grossTon: number | null | undefined;
  tareTon: number | null | undefined;
  deductionTon: number | null | undefined;
  deductionPct: number | null | undefined;
}) {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const grossQtl = Number(input.grossTon ?? 0) * 10;
  const tareQtl = Number(input.tareTon ?? 0) * 10;
  const netQtl = Math.max(0, grossQtl - tareQtl);
  const pct = Number(input.deductionPct ?? 0);
  if (pct > 0) {
    return { tareQtl: round(tareQtl), deductionQtl: round((pct / 100) * netQtl), deductionPct: pct };
  }
  const deductionQtl = Number(input.deductionTon ?? 0) * 10;
  return {
    tareQtl: round(tareQtl),
    deductionQtl: round(deductionQtl),
    deductionPct: netQtl > 0 ? Math.round((deductionQtl / netQtl) * 10000) / 100 : 0,
  };
}
