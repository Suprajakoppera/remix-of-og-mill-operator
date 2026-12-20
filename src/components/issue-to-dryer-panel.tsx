import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StorageActivityCard } from "@/components/storage-activity-card";
import { isStorageLocationHolding } from "@/lib/storage-activity";
import { QuickFillChips } from "@/components/quick-fill-chips";
import { matchSourceQuantity } from "@/lib/quick-fill";
import { buildPaddyEntries } from "@/lib/inventory";
import { BatchHistory } from "@/components/batch-history";
import { qtl, sentenceCaseProcess, ton } from "@/lib/format";
import { toast } from "sonner";
import { useLanguage } from "@/lib/language";
import { getIntlLocale } from "@/lib/language-settings";

type Selection = {
  id: string;
  name: string;
  quantity: number;
  order: number;
  loadingIssueId?: string | null;
};
type Analysis = {
  id: string;
  drying_session_id?: string | null;
  plant_batch_id?: string | null;
  stage: string;
  broken: number | null;
  rice: number | null;
  discolour_grain: number | null;
  moisture: number | null;
  created_at: string;
};

function relation(value: any) {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

function readIssueDryerSessionValue<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.sessionStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

function metadata(event: any) {
  const issue = relation(event.paddy_issued_for_production);
  const batch = relation(issue?.paddy_batches);
  return {
    process: event.process || issue?.process || batch?.process || "—",
    variety: event.variety || batch?.variety || "—",
  };
}

function AnalysisTable({ records }: { records: Analysis[] }) {
  const { t } = useLanguage();
  if (records.length === 0)
    return <div className="text-xs text-muted-foreground">{t("No analysis recorded")}</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-blue-200">
            <th className="py-1 text-left">{t("Stage")}</th>
            <th className="py-1 text-center">{t("Broken (%)")}</th>
            <th className="py-1 text-center">{t("Rice (%)")}</th>
            <th className="py-1 text-center">{t("Discolour Grain (%)")}</th>
            <th className="py-1 text-center">{t("Moisture (%)")}</th>
            <th className="py-1 text-right">{t("Recorded")}</th>
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr key={record.id} className="border-b border-blue-100">
              <td className="py-1">
                {record.stage === "before"
                  ? "Before Drying"
                  : record.stage === "during"
                    ? "During Drying"
                    : "After Drying"}
              </td>
              <td className="py-1 text-center">
                {record.broken == null ? "—" : `${record.broken}%`}
              </td>
              <td className="py-1 text-center">{record.rice == null ? "—" : `${record.rice}%`}</td>
              <td className="py-1 text-center">
                {record.discolour_grain == null ? "—" : `${record.discolour_grain}%`}
              </td>
              <td className="py-1 text-center">
                {record.moisture == null ? "—" : `${record.moisture}%`}
              </td>
              <td className="py-1 text-right text-muted-foreground">
                {new Date(record.created_at).toLocaleString(getIntlLocale())}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IssueToDryerPanel() {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [selectedSilos, setSelectedSilos] = useState<Selection[]>(() =>
    readIssueDryerSessionValue("issue-dryer-selected-silos", []),
  );
  const [selectedDryers, setSelectedDryers] = useState<Selection[]>(() =>
    readIssueDryerSessionValue("issue-dryer-selected-dryers", []),
  );
  const [activeTab, setActiveTab] = useState("select-dryer");
  // Until the operator types a dryer quantity, a single selected dryer follows the silo total.
  const [dryerQtyTouched, setDryerQtyTouched] = useState(false);
  const [analysisBatch, setAnalysisBatch] = useState<any>(null);
  const [analysis, setAnalysis] = useState({
    stage: "before",
    broken: "",
    rice: "",
    discolour_grain: "",
    moisture: "",
  });

  useEffect(() => {
    if (selectedSilos.length === 0 && selectedDryers.length === 0) {
      window.sessionStorage.removeItem("issue-dryer-selected-silos");
      window.sessionStorage.removeItem("issue-dryer-selected-dryers");
      return;
    }
    window.sessionStorage.setItem("issue-dryer-selected-silos", JSON.stringify(selectedSilos));
    window.sessionStorage.setItem("issue-dryer-selected-dryers", JSON.stringify(selectedDryers));
  }, [selectedSilos, selectedDryers]);

  const { data: silos = [] } = useQuery({
    queryKey: ["issue-dryer-silos"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, quantity, capacity, activity_status, drying_status, loading_process, loading_variety, loading_issue_id",
          )
          .eq("type", "paddy_silo")
          .order("name")
      ).data ?? [],
  });
  const { data: dryers = [] } = useQuery({
    queryKey: ["issue-dryer-dryers"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, quantity, capacity, activity_status, drying_status, loading_process, loading_variety",
          )
          .eq("type", "dryer")
          .order("name")
      ).data ?? [],
  });
  const { data: issuedBatches = [], isFetched: issuedBatchesLoaded } = useQuery({
    queryKey: ["issue-dryer-issued-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_issued_for_production")
          .select(
            "id, issue_name, issued_qty, issued_at, process, paddy_batches(id, batch_number, variety, process, paddy_intakes(lot_number)), production_runs!paddy_issued_for_production_id(paddy_silo_id, paddy_used_qtl, created_at)",
          )
          .order("issued_at", { ascending: true })
      ).data ?? [],
  });
  const { data: initialBatches = [] } = useQuery({
    queryKey: ["issue-dryer-initial-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_batches")
          .select("id, batch_number, variety, process, paddy_intakes(paddy_silo_id, lot_number)")
          .order("created_at", { ascending: false })
      ).data ?? [],
  });
  const { data: events = [], isFetched: eventsLoaded } = useQuery({
    queryKey: ["issue-dryer-events"],
    queryFn: async () =>
      (
        await supabase
          .from("drying_events")
          .select(
            "id, drying_session_id, paddy_silo_id, dryer_id, unload_silo_id, qty, status, created_at, unloaded_at, process, variety, process_done, issued_group_key, plant_batch_id, dried_plant_batch_id, cooked_plant_batch_id, silo_selection_order, dryer_selection_order, paddy_issued_for_production!drying_events_paddy_issued_for_production_id_fkey(id, issue_name, process, paddy_batches(id, batch_number, variety, process, paddy_intakes(lot_number)))",
          )
          .in("status", ["issued", "unloaded", "issued_to_production"])
          .order("created_at", { ascending: false })
      ).data ?? [],
    refetchInterval: 3000,
  });
  const { data: dryerHoldingEntries = [] } = useQuery({
    queryKey: ["issue-dryer-holding-entries"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dryer_holding_entries")
        .select("id, dryer_id, plant_batch_id, quantity, status, entered_at, closed_at, transferred_at")
        .order("entered_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 3000,
  });
  const { data: dryerHoldingSources = [] } = useQuery({
    queryKey: ["issue-dryer-holding-sources"],
    queryFn: async () =>
      (
        await supabase
          .from("plant_batch_source_allocations")
          .select("plant_batch_id, source_silo_id, source_batch_type, source_batch_id, source_issue_id, quantity")
      ).data ?? [],
    refetchInterval: 3000,
  });
  const { data: plantBatches = [] } = useQuery({
    queryKey: ["issue-dryer-plant-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("plant_batches")
          .select("id, drying_session_id, plant_batch_number, process, variety")
          .order("plant_batch_number")
      ).data ?? [],
  });
  const { data: analyses = [] } = useQuery({
    queryKey: ["issue-dryer-analysis"],
    queryFn: async () =>
      (
        await supabase
          .from("analysis_records")
          .select(
            "id, drying_session_id, plant_batch_id, stage, broken, rice, discolour_grain, moisture, created_at",
          )
          .order("created_at", { ascending: true })
      ).data ?? [],
  });

  const grouped = useMemo(() => {
    const map = new Map<string, any>();
    events.forEach((event: any) => {
      const sessionId = String(event.drying_session_id || "");
      // Batches issued through a holding are listed from the holding itself, further down.
      if (!sessionId || sessionId.startsWith("clean-issue-")) return;
      const batch = map.get(sessionId) ?? { sessionId, events: [], createdAt: event.created_at };
      batch.events.push(event);
      map.set(sessionId, batch);
    });
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [events]);
  // Raw intake leaves the paddy batch without a process; the production issue carries it.
  const processForSourceBatch = (sourceBatch: any, source: any) => {
    if (sourceBatch?.process) return sourceBatch.process;
    // One paddy batch can be issued several times with different processes, so the
    // exact issue wins; the batch-wide match is only for sources that name no issue.
    const exact = source?.source_issue_id
      ? issuedBatches.find(
          (item: any) => item.process && String(item.id) === String(source.source_issue_id),
        )
      : null;
    if (exact) return exact.process;
    if (source?.source_issue_id) return "";
    const issue = issuedBatches.find(
      (item: any) =>
        item.process &&
        String(relation(item.paddy_batches)?.id) === String(source?.source_batch_id),
    );
    return issue?.process || "";
  };
  const holdingGroups = useMemo(() => {
    const map = new Map<string, any>();
    dryerHoldingEntries.forEach((entry: any) => {
      const plantBatch = plantBatches.find(
        (batch: any) => String(batch.id) === String(entry.plant_batch_id),
      );
      const sessionId = String(plantBatch?.drying_session_id || entry.plant_batch_id || entry.id);
      const sources = dryerHoldingSources.filter(
        (source: any) => String(source.plant_batch_id) === String(entry.plant_batch_id),
      );
      const sourceBatch = initialBatches.find(
        (item: any) => String(item.id) === String(sources[0]?.source_batch_id),
      );
      const process = plantBatch?.process || processForSourceBatch(sourceBatch, sources[0]) || "—";
      const variety = plantBatch?.variety || sourceBatch?.variety || "—";
      map.set(sessionId, {
        sessionId,
        createdAt: entry.entered_at,
        holdingEntry: entry,
        plantBatch,
        sources,
        events: sources.length > 0
          ? sources.map((source: any) => ({
              id: `${entry.id}-${source.source_silo_id}`,
              drying_session_id: sessionId,
              paddy_silo_id: source.source_silo_id,
              dryer_id: entry.dryer_id,
              plant_batch_id: entry.plant_batch_id,
              qty: Number(source.quantity || 0),
              status: "issued",
              created_at: entry.entered_at,
              process: source.process || process,
              variety: source.variety || variety,
              silo_selection_order: 1,
              dryer_selection_order: 1,
            }))
          : [{
              id: entry.id,
              drying_session_id: sessionId,
              dryer_id: entry.dryer_id,
              plant_batch_id: entry.plant_batch_id,
              qty: Number(entry.quantity || 0),
              status: "issued",
              created_at: entry.entered_at,
              process,
              variety,
              paddy_silo_id: null,
              silo_selection_order: null,
              dryer_selection_order: 1,
            }],
      });
    });
    return Array.from(map.values());
  }, [dryerHoldingEntries, dryerHoldingSources, initialBatches, issuedBatches, plantBatches]);
  const siloInventory = (siloId: string) => buildPaddyEntries(siloId, issuedBatches, events);
  const activeBatches = [
    ...grouped.filter((batch) => batch.events.some((event: any) => event.status === "issued")),
    ...holdingGroups.filter((holding: any) =>
      ["open", "pending"].includes(holding.holdingEntry.status) &&
      !holding.holdingEntry.transferred_at &&
      !grouped.some((batch) => batch.sessionId === holding.sessionId),
    ),
  ];
  const transferredBatches = grouped.filter((batch) =>
    batch.events.every((event: any) => event.status === "unloaded"),
  );
  const cleanTransferredBatches = holdingGroups.filter(
    (holding: any) =>
      Boolean(holding.holdingEntry.transferred_at) ||
      ["closed", "completed"].includes(holding.holdingEntry.status),
  );
  const sourceTotal = selectedSilos.reduce((sum, item) => sum + item.quantity, 0);
  const destinationTotal = selectedDryers.reduce((sum, item) => sum + item.quantity, 0);
  const quantitiesMatch = sourceTotal > 0 && Math.abs(sourceTotal - destinationTotal) < 0.0001;
  const selectedSiloInventory = selectedSilos.flatMap((selection) => {
    const currentEntries = [...siloInventory(selection.id)].sort(
      (a: any, b: any) => new Date(a.loadedAt || 0).getTime() - new Date(b.loadedAt || 0).getTime(),
    );
    if (currentEntries.length > 0) {
      return currentEntries.map((entry: any) => ({
        ...entry,
        siloId: selection.id,
        siloName: selection.name,
      }));
    }

    const issue = issuedBatches.find(
      (item: any) => String(item.id) === String(selection.loadingIssueId),
    );
    const initialBatch = initialBatches.find((item: any) => {
      const intakes = Array.isArray(item.paddy_intakes)
        ? item.paddy_intakes
        : item.paddy_intakes
          ? [item.paddy_intakes]
          : [];
      return intakes.some((intake: any) => String(intake.paddy_silo_id) === String(selection.id));
    });
    const sourceItem = issue || (initialBatch ? {
      batch_id: initialBatch.id,
      issued_qty: Number(selection.quantity || 0),
      process: initialBatch.process,
      paddy_batches: initialBatch,
    } : null);
    if (!sourceItem) return [];
    return [{
      id: `${selection.id}-${sourceItem.id || sourceItem.batch_id}`,
      siloId: selection.id,
      siloName: selection.name,
      sourceItem,
      batchId: sourceItem.paddy_batches?.id || sourceItem.batch_id || null,
      sourceType: "paddy_batch",
      sourceBatchId: sourceItem.paddy_batches?.id || sourceItem.batch_id || null,
      quantity: Number(sourceItem.issued_qty || selection.quantity || 0),
      remainingQty: Number(sourceItem.issued_qty || selection.quantity || 0),
      lotNumber: sourceItem.paddy_batches?.paddy_intakes?.[0]?.lot_number || "—",
      variety: sourceItem.paddy_batches?.variety || "—",
      processStage: sourceItem.process || sourceItem.paddy_batches?.process || "—",
    }];
  });
  const selectedProcesses = Array.from(
    new Set(selectedSiloInventory.map((entry: any) => entry.processStage).filter(Boolean)),
  ).map((value) => sentenceCaseProcess(String(value)));
  const selectedVarieties = Array.from(
    new Set(selectedSiloInventory.map((entry: any) => entry.variety).filter(Boolean)),
  );
  const selectedLots = Array.from(
    new Set(selectedSiloInventory.map((entry: any) => entry.lotNumber).filter(Boolean)),
  );

  const toggle = (items: Selection[], setItems: (items: Selection[]) => void, item: any) => {
    if (!isStorageLocationHolding(item.activity_status, item.drying_status)) return;
    const id = String(item.id);
    if (items.some((selected) => selected.id === id))
      setItems(
        items
          .filter((selected) => selected.id !== id)
          .map((selected, index) => ({ ...selected, order: index + 1 })),
      );
    else setItems([...items, {
      id,
      name: item.name,
      quantity: Number(item.defaultQuantity ?? 0),
      order: items.length + 1,
      loadingIssueId: item.loading_issue_id || null,
    }]);
  };
  const updateQuantity = (
    items: Selection[],
    setItems: (items: Selection[]) => void,
    id: string,
    value: string,
  ) =>
    setItems(
      items.map((item) =>
        item.id === id ? { ...item, quantity: Math.max(0, Number(value) || 0) } : item,
      ),
    );

  const dryerRoom = (id: string) => {
    const dryer: any = dryers.find((item: any) => String(item.id) === id);
    return dryer?.capacity == null
      ? null
      : Math.max(0, Number(dryer.capacity || 0) - Number(dryer.quantity || 0));
  };
  const matchForDryer = (id: string) =>
    matchSourceQuantity({
      sourceTotal,
      otherDestinationsTotal: selectedDryers
        .filter((item) => item.id !== id)
        .reduce((sum, item) => sum + item.quantity, 0),
      room: dryerRoom(id),
    });
  const onlyDryer = selectedDryers.length === 1 ? selectedDryers[0] : null;
  const onlyDryerMatch = onlyDryer ? matchForDryer(onlyDryer.id) : 0;
  useEffect(() => {
    if (!onlyDryer || dryerQtyTouched || sourceTotal <= 0) return;
    if (Math.abs(onlyDryer.quantity - onlyDryerMatch) < 0.0001) return;
    setSelectedDryers([{ ...onlyDryer, quantity: onlyDryerMatch }]);
  }, [onlyDryer, onlyDryerMatch, dryerQtyTouched, sourceTotal]);

  const issue = useMutation({
    mutationFn: async () => {
      if (!quantitiesMatch || !selectedSilos.length || !selectedDryers.length)
        throw new Error("Source and destination quantities must match");
      if (!eventsLoaded || !issuedBatchesLoaded)
        throw new Error("Silo contents are still loading. Please try again in a moment.");
      const sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      // Take from each selected silo oldest batch first, so every batch keeps its own history.
      const sourceAllocations = selectedSilos.flatMap((selection) => {
        let remaining = Number(selection.quantity || 0);
        const rows: any[] = [];
        selectedSiloInventory
          .filter((entry: any) => String(entry.siloId) === String(selection.id))
          .forEach((entry: any) => {
            if (remaining <= 0.0001) return;
            const quantity = Number(
              Math.min(remaining, Number(entry.remainingQty ?? entry.quantity ?? 0)).toFixed(3),
            );
            if (quantity <= 0) return;
            const sourceType = entry.sourceType || "paddy_batch";
            rows.push({
              source_silo_id: selection.id,
              source_type: sourceType,
              source_batch_id: entry.sourceBatchId || entry.batchId || null,
              source_issue_id: sourceType === "paddy_batch" ? (entry.sourceItem?.id ?? null) : null,
              quantity,
            });
            remaining -= quantity;
          });
        if (remaining > 0.0001) {
          // Stock in the silo beyond what the batch records cover still moves with the last batch.
          if (rows.length > 0) {
            rows[rows.length - 1].quantity = Number((rows[rows.length - 1].quantity + remaining).toFixed(3));
          } else {
            rows.push({
              source_silo_id: selection.id,
              source_type: "silo_allocation",
              source_batch_id: null,
              source_issue_id: null,
              quantity: Number(remaining.toFixed(3)),
            });
          }
        }
        return rows;
      });
      if (sourceAllocations.length === 0) {
        throw new Error("Unable to identify the selected source batch");
      }
      const { error } = await supabase.rpc("start_drying_batch", {
        p_session_id: sessionId,
        p_silo_ids: selectedSilos.map((item) => item.id),
        p_silo_quantities: selectedSilos.map((item) => item.quantity),
        p_silo_orders: selectedSilos.map((item) => item.order),
        p_dryer_ids: selectedDryers.map((item) => item.id),
        p_dryer_quantities: selectedDryers.map((item) => item.quantity),
        p_dryer_orders: selectedDryers.map((item) => item.order),
        p_paddy_issued_for_production_id: sourceAllocations[0].source_type === "paddy_batch"
          ? selectedSiloInventory[0]?.sourceItem?.id ?? null
          : null,
        p_source_allocations: sourceAllocations,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success(t("Issued to Dryer"));
      setSelectedSilos([]);
      setSelectedDryers([]);
      window.sessionStorage.removeItem("issue-dryer-selected-silos");
      window.sessionStorage.removeItem("issue-dryer-selected-dryers");
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["issue-dryer-events"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-holding-entries"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-holding-sources"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-plant-batches"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-silos"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-dryers"] }),
        queryClient.refetchQueries({ queryKey: ["storage-paddy-silos-issue"] }),
        queryClient.refetchQueries({ queryKey: ["storage-dryers"] }),
      ]);
      queryClient.invalidateQueries({ queryKey: ["storage-places"] });
      queryClient.invalidateQueries({ queryKey: ["plant-batches"] });
      queryClient.invalidateQueries({ queryKey: ["dryer-holding-entries-start"] });
    },
    onError: (error: any) => toast.error(error.message || "Failed to issue to Dryer"),
  });
  const complete = useMutation({
    mutationFn: async (batch: any) => {
      if (batch.holdingEntry?.status === "pending") {
        const { error: statusError } = await supabase
          .from("dryer_holding_entries")
          .update({ status: "open" })
          .eq("id", batch.holdingEntry.id)
          .eq("status", "pending");
        if (statusError) throw statusError;
      }
      const { error } = await supabase.rpc(
        batch.holdingEntry ? "complete_clean_dryer_transfer" : "complete_drying_batch",
        batch.holdingEntry
          ? { p_holding_entry_id: batch.holdingEntry.id }
          : { p_session_id: batch.sessionId },
      );
      if (error) throw error;
      // The holding stays open after the transfer: starting the dryer is what closes it.
    },
    onSuccess: async () => {
      toast.success(t("Transfer completed"));
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-events"] });
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-holding-entries"] });
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-holding-sources"] });
      queryClient.invalidateQueries({ queryKey: ["storage-places"] });
      queryClient.invalidateQueries({ queryKey: ["storage-dryers"] });
      queryClient.invalidateQueries({ queryKey: ["dryer-holding-entries-start"] });
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-silos"] });
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-dryers"] });
      queryClient.invalidateQueries({ queryKey: ["drying-events"] });
      queryClient.invalidateQueries({ queryKey: ["plant-batches"] });
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ["issue-dryer-silos"] }),
        queryClient.refetchQueries({ queryKey: ["issue-dryer-dryers"] }),
        queryClient.refetchQueries({ queryKey: ["storage-paddy-silos-issue"] }),
        queryClient.refetchQueries({ queryKey: ["storage-dryers"] }),
      ]);
    },
    onError: (error: any) => toast.error(error.message || "Failed to complete transfer"),
  });
  const saveAnalysis = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("analysis_records")
        .insert({
          drying_session_id: analysisBatch.sessionId,
          plant_batch_id: analysisBatch.plantBatchId,
          stage: analysis.stage,
          broken: analysis.broken === "" ? null : Number(analysis.broken),
          rice: analysis.rice === "" ? null : Number(analysis.rice),
          discolour_grain:
            analysis.discolour_grain === "" ? null : Number(analysis.discolour_grain),
          moisture: analysis.moisture === "" ? null : Number(analysis.moisture),
        });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(t("Analysis recorded"));
      setAnalysisBatch(null);
      setAnalysis({ stage: "before", broken: "", rice: "", discolour_grain: "", moisture: "" });
      queryClient.invalidateQueries({ queryKey: ["issue-dryer-analysis"] });
    },
    onError: (error: any) => toast.error(error.message || "Failed to record analysis"),
  });

  const renderBatch = (batch: any, transferred: boolean) => {
    const plantBatch = plantBatches.find(
      (item: any) => String(item.drying_session_id) === String(batch.sessionId),
    ) || batch.plantBatch;
    const records = analyses.filter(
      (record: Analysis) =>
        String(record.drying_session_id) === String(batch.sessionId) ||
        String(record.plant_batch_id) === String(plantBatch?.id),
    );
    const info = batch.events.map(metadata);
    const sourceMetadata = batch.sources?.map((source: any) => {
      const sourceBatch = initialBatches.find(
        (item: any) => String(item.id) === String(source.source_batch_id),
      );
      return {
        process: source.process || plantBatch?.process || processForSourceBatch(sourceBatch, source),
        variety: source.variety || plantBatch?.variety || sourceBatch?.variety || "",
      };
    }) ?? [];
    const sources = Array.from(
      batch.events
        .filter((event: any) => event.paddy_silo_id)
        .reduce((map: Map<string, any>, event: any) => {
          const key = String(event.paddy_silo_id);
          const existing = map.get(key);
          map.set(key, existing ? { ...existing, qty: Number(existing.qty || 0) + Number(event.qty || 0) } : event);
          return map;
        }, new Map())
        .values(),
    );
    const sourceProcesses = Array.from(
      new Set(
        [...info, ...sourceMetadata]
          .map((item) => item.process)
          .filter((value) => String(value || "").trim()),
      ),
    ).map((value) => sentenceCaseProcess(String(value)));
    const sourceVarieties = Array.from(
      new Set(
        [...info, ...sourceMetadata]
          .map((item) => item.variety)
          .filter((value) => String(value || "").trim()),
      ),
    );
      const fromTotal = sources.reduce((sum: number, event: any) => sum + Number(event.qty || 0), 0);
    const destinations = batch.holdingEntry
      ? [{
          id: batch.holdingEntry.id,
          dryer_id: batch.holdingEntry.dryer_id,
          qty: Number(batch.holdingEntry.quantity || 0),
          dryer_selection_order: 1,
        }]
      : Array.from(
          batch.events
            .filter((event: any) => event.dryer_id)
            .reduce((map: Map<string, any>, event: any) => {
              const key = String(event.dryer_id);
              const existing = map.get(key);
              map.set(key, existing ? { ...existing, qty: Number(existing.qty || 0) + Number(event.qty || 0) } : event);
              return map;
            }, new Map())
            .values(),
        );
    const toTotal = destinations.reduce(
      (sum: number, event: any) => sum + Number(event.qty || 0),
      0,
    );
    const destinationRecords = destinations.map((event: any) =>
      dryers.find((dryer: any) => String(dryer.id) === String(event.dryer_id)),
    );
    const destinationProcesses = Array.from(
      new Set(
        destinationRecords
          .map((dryer: any) => dryer?.loading_process)
          .filter((value: any) => String(value || "").trim()),
      ),
    ).map((value) => sentenceCaseProcess(String(value)));
    const destinationVarieties = Array.from(
      new Set(
        destinationRecords
          .map((dryer: any) => dryer?.loading_variety)
          .filter((value: any) => String(value || "").trim()),
      ),
    );
    return (
      <Card
        key={batch.sessionId}
        className={`${transferred ? "border-green-200 bg-green-50" : "border-blue-200 bg-blue-50"} p-4`}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between border-b border-blue-200 pb-3">
            <div>
              <div className="text-lg font-semibold">
                {t("PLANT BATCH")} PB{plantBatch?.plant_batch_number ?? batch.plantBatch?.plant_batch_number ?? "—"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {t("Dryer")} · {transferred ? t("Transfer Completed") : t("Waiting for Transfer Complete")}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {t("Transfer Started")}: {new Date(batch.createdAt).toLocaleString(getIntlLocale())}
              </div>
              {transferred && (batch.holdingEntry?.transferred_at || batch.holdingEntry?.closed_at) ? (
                <div className="mt-1 text-xs font-medium text-green-700">
                  {t("Transfer Completed")}: {new Date(batch.holdingEntry.transferred_at || batch.holdingEntry.closed_at).toLocaleString(getIntlLocale())}
                </div>
              ) : null}
            </div>
            <Badge variant="secondary">
              {qtl(fromTotal)} → {qtl(toTotal)} {Math.abs(fromTotal - toTotal) < 0.0001 ? "✓" : "✗"}
            </Badge>
          </div>
          <div className="grid gap-3 rounded-md border border-blue-200 bg-blue-100/70 p-3 text-sm sm:grid-cols-2">
            <div>
              <div className="font-semibold text-slate-700">{t("SOURCE")}</div>
              <div>{t("Process")}: {sourceProcesses.join(" • ") || "—"}</div>
              <div>{t("Variety")}: {sourceVarieties.join(" • ") || "—"}</div>
            </div>
            <div>
              <div className="font-semibold text-slate-700">{t("DESTINATION")}</div>
              <div>{t("Process")}: {destinationProcesses.join(" • ") || "—"}</div>
              <div>{t("Variety")}: {destinationVarieties.join(" • ") || "—"}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="mb-2 text-xs text-muted-foreground">{t("From Silos")}</div>
              {sources.map((event: any) => (
                <div key={event.id} className="mb-2">
                  <Badge variant="outline" className="mb-1">
                    {t("Silo")} {event.silo_selection_order || "1"}
                  </Badge>
                  <div className="font-medium">
                  {silos.find((item: any) => String(item.id) === String(event.paddy_silo_id))
                    ?.name || t("Paddy Silo")}
                  </div>
                  <div className="font-medium">
                    {t("PLANT BATCH")} PB{plantBatch?.plant_batch_number ?? "—"}
                  </div>
                  <div className="text-muted-foreground">{ton(event.qty)}</div>
                </div>
              ))}
            </div>
            <div>
              <div className="mb-2 text-xs text-muted-foreground">{t("To Dryers")}</div>
              {destinations.map((event: any) => (
                <div key={event.id} className="mb-2">
                  <Badge variant="outline" className="mb-1">
                    {t("Dryer")} {event.dryer_selection_order}
                  </Badge>
                  <div className="font-medium">
                    {dryers.find((item: any) => String(item.id) === String(event.dryer_id))?.name ||
                      t("Dryer")}
                  </div>
                  <div className="text-muted-foreground">{ton(event.qty)}</div>
                </div>
              ))}
            </div>
          </div>
          <BatchHistory batchId={plantBatch?.id} />
          <div className="rounded border border-blue-200 bg-white/80 p-3 text-xs">
            <div className="mb-2 text-sm font-semibold">{t("DRYING HISTORY")}</div>
            <div className="mb-3 text-muted-foreground">{t("No dryer run history recorded yet.")}</div>
            <div className="mb-2 text-sm font-semibold">{t("ANALYSIS")}</div>
            <AnalysisTable records={records as Analysis[]} />
            <Button
              size="sm"
              variant="outline"
              className="mt-3 w-full"
              onClick={() => {
                setAnalysisBatch({ sessionId: batch.sessionId, plantBatchId: plantBatch?.id });
                setAnalysis({
                  stage: "before",
                  broken: "",
                  rice: "",
                  discolour_grain: "",
                  moisture: "",
                });
              }}
            >
              {t("+ ADD ANALYSIS")}
            </Button>
          </div>
          {!transferred && (
            <Button
              className="h-10 w-full bg-green-600 hover:bg-green-700 thumb-bar"
              disabled={complete.isPending}
              onClick={() => complete.mutate(batch)}
            >
              {complete.isPending ? t("Completing…") : t("TRANSFER COMPLETE")}
            </Button>
          )}
        </div>
      </Card>
    );
  };

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
      <TabsList className="w-full justify-start">
        <TabsTrigger value="select-dryer">{t("Select Dryer")}</TabsTrigger>
        <TabsTrigger value="active-batches">{t("Active Batches")}</TabsTrigger>
        <TabsTrigger value="transferred-batches">{t("Transferred Batches")}</TabsTrigger>
      </TabsList>
      <TabsContent value="select-dryer">
        <Card className="p-4">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label className="text-base font-semibold">{t("Select Paddy Silos")}</Label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {silos.map((silo: any) => {
                  const selected = selectedSilos.find((item) => item.id === String(silo.id));
                  const inventory = siloInventory(String(silo.id));
                  const processes = Array.from(
                    new Set(inventory.map((entry: any) => entry.processStage).filter(Boolean)),
                  ) as string[];
                  const varieties = Array.from(
                    new Set(inventory.map((entry: any) => entry.variety).filter(Boolean)),
                  ) as string[];
                  return (
                    <StorageActivityCard
                      key={silo.id}
                      id={String(silo.id)}
                      name={silo.name}
                      type="Paddy Silo"
                      quantity={Number(silo.quantity || 0)}
                      capacity={silo.capacity}
                      activity={silo.activity_status}
                      drying_status={silo.drying_status}
                      loading_process={silo.loading_process}
                      loading_variety={silo.loading_variety}
                      isSelected={Boolean(selected)}
                      selectionOrder={selected?.order ?? null}
                      isSelectable={isStorageLocationHolding(
                        silo.activity_status,
                        silo.drying_status,
                      )}
                      onClick={() =>
                        toggle(selectedSilos, setSelectedSilos, {
                          ...silo,
                          defaultQuantity: Number(silo.quantity || 0),
                        })
                      }
                      inventory={inventory}
                      processes={processes}
                      varieties={varieties}
                      viewMode="graphics"
                      siloGraphicType="paddy_silo"
                    />
                  );
                })}
              </div>
            </div>
            <Card className="md:col-span-2 mt-4 w-full border border-border bg-muted/50 p-4">
              {selectedSilos.length > 0 ? (
                <>
                  <div className="text-sm font-medium">
                    {t("Selected silos")}: {selectedSilos.map((item) => item.name).join(", ")}
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div><div className="text-xs text-muted-foreground">{t("Batch")}</div><div className="font-semibold">{selectedSiloInventory[0]?.sourceLabel || "—"}</div></div>
                    <div><div className="text-xs text-muted-foreground">{t("Processes")}</div><div className="font-semibold">{selectedProcesses.join(", ") || "—"}</div></div>
                    <div><div className="text-xs text-muted-foreground">{t("Varieties")}</div><div className="font-semibold">{selectedVarieties.join(", ") || "—"}</div></div>
                    <div><div className="text-xs text-muted-foreground">{t("Filled")}</div><div className="font-semibold">{ton(selectedSilos.reduce((sum, item) => sum + Number(silos.find((silo: any) => String(silo.id) === item.id)?.quantity || 0), 0))}</div></div>
                    <div><div className="text-xs text-muted-foreground">{t("Available")}</div><div className="font-semibold">{ton(selectedSilos.reduce((sum, item) => sum + Number(silos.find((silo: any) => String(silo.id) === item.id)?.capacity || 0) - Number(silos.find((silo: any) => String(silo.id) === item.id)?.quantity || 0), 0))}</div></div>
                    <div><div className="text-xs text-muted-foreground">{t("Lot")}</div><div className="font-semibold">{selectedLots.join(", ") || "—"}</div></div>
                  </div>
                  <div className="mt-4 space-y-2">
                    <div className="text-xs text-muted-foreground">{t("Current batches")}</div>
                    {selectedSiloInventory.length > 0 ? selectedSiloInventory.map((entry: any) => (
                      <div key={`${entry.siloName}-${entry.id}`} className="rounded-xl border border-border bg-slate-50 p-3">
                        <div className="flex items-center justify-between gap-2"><div className="font-medium">{entry.sourceLabel || "Input Batch"}</div><div className="text-xs text-muted-foreground">{ton(entry.quantity)}</div></div>
                        <div className="mt-1 text-xs text-muted-foreground">{sentenceCaseProcess(entry.processStage)} · {entry.variety || "—"} · Lot {entry.lotNumber || "—"}</div>
                      </div>
                    )) : <div className="text-sm text-muted-foreground">{t("No current input batches.")}</div>}
                  </div>
                </>
              ) : <div className="text-sm text-muted-foreground">{t("Select one or more paddy silos to view their details.")}</div>}
            </Card>
            <div className="md:col-span-2 mt-4 w-full space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("Selected silo quantities")}</div>
              {selectedSilos.length > 0 ? selectedSilos.map((item) => (
                <div key={`selected-silo-${item.id}`} className="space-y-2 rounded-xl border border-border bg-white p-3">
                  <div className="flex items-center justify-between text-sm font-medium"><span>{item.order}. {item.name}</span><span className="text-muted-foreground">{ton(item.quantity)}</span></div>
                  <QuickFillChips
                    value={item.quantity}
                    max={Number((silos.find((silo: any) => String(silo.id) === item.id) as any)?.quantity || 0)}
                    fills={[{ label: t("Use Full Silo"), value: Number((silos.find((silo: any) => String(silo.id) === item.id) as any)?.quantity || 0) }]}
                    onChange={(next) => updateQuantity(selectedSilos, setSelectedSilos, item.id, String(next))}
                  />
                  <Input type="number" min="0.001" step="0.001" value={item.quantity || ""} onChange={(event) => updateQuantity(selectedSilos, setSelectedSilos, item.id, event.target.value)} />
                </div>
              )) : <div className="text-sm text-muted-foreground">{t("Select a paddy silo to enter its quantity.")}</div>}
            </div>
            <div className="md:col-span-2">
              <Label className="text-base font-semibold">{t("Select Dryers")}</Label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {dryers.map((dryer: any) => {
                  const selected = selectedDryers.find((item) => item.id === String(dryer.id));
                  const inventory = events
                    .filter(
                      (event: any) =>
                        String(event.dryer_id) === String(dryer.id) && event.status === "issued",
                    )
                    .map((event: any) => {
                      const item = metadata(event);
                      return {
                        id: event.id,
                        quantity: Number(event.qty || 0),
                        variety: item.variety,
                        processStage: item.process,
                        sourceLabel: "Paddy Silo",
                        loadedAt: event.created_at,
                      };
                    });
                  const processes = Array.from(
                    new Set(inventory.map((entry: any) => entry.processStage).filter(Boolean)),
                  ) as string[];
                  const varieties = Array.from(
                    new Set(inventory.map((entry: any) => entry.variety).filter(Boolean)),
                  ) as string[];
                  return (
                    <StorageActivityCard
                      key={dryer.id}
                      id={String(dryer.id)}
                      name={dryer.name}
                      type="Dryer"
                      quantity={Number(dryer.quantity || 0)}
                      capacity={dryer.capacity}
                      activity={dryer.activity_status}
                      drying_status={dryer.drying_status}
                      loading_process={dryer.loading_process}
                      loading_variety={dryer.loading_variety}
                      isSelected={Boolean(selected)}
                      selectionOrder={selected?.order ?? null}
                      isSelectable={isStorageLocationHolding(
                        dryer.activity_status,
                        dryer.drying_status,
                      )}
                      onClick={() => {
                        setDryerQtyTouched(false);
                        toggle(selectedDryers, setSelectedDryers, {
                          ...dryer,
                          defaultQuantity: Math.max(
                            0,
                            Number(dryer.capacity || 0) - Number(dryer.quantity || 0),
                          ),
                        });
                      }}
                      inventory={inventory}
                      processes={processes}
                      varieties={varieties}
                      viewMode="graphics"
                      siloGraphicType="dryer"
                    />
                  );
                })}
              </div>
            </div>
            <div className="md:col-span-2 mt-4 w-full space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("Selected dryer quantities")}</div>
              {selectedDryers.length > 0 ? selectedDryers.map((item) => (
                <div key={`selected-dryer-${item.id}`} className="space-y-2 rounded-xl border border-border bg-white p-3">
                  <div className="flex items-center justify-between text-sm font-medium"><span>{item.order}. {item.name}</span><span className="text-muted-foreground">{ton(item.quantity)}</span></div>
                  <QuickFillChips
                    value={item.quantity}
                    max={dryerRoom(item.id)}
                    fills={[{ label: `⚡ ${t("Match Source")}: ${ton(matchForDryer(item.id))}`, value: matchForDryer(item.id) }]}
                    onChange={(next) => {
                      setDryerQtyTouched(true);
                      updateQuantity(selectedDryers, setSelectedDryers, item.id, String(next));
                    }}
                  />
                  <Input type="number" min="0.001" step="0.001" value={item.quantity || ""} onChange={(event) => { setDryerQtyTouched(true); updateQuantity(selectedDryers, setSelectedDryers, item.id, event.target.value); }} />
                </div>
              )) : <div className="text-sm text-muted-foreground">{t("Select a dryer to enter its quantity.")}</div>}
            </div>
          </div>
          <div className="mt-4 rounded border bg-slate-50 p-3 text-sm">
            <div>
              {t("From Silos")}: <b>{ton(sourceTotal)}</b>
            </div>
            <div>
              {t("To Dryers")}: <b>{ton(destinationTotal)}</b>
            </div>
            <div className={quantitiesMatch ? "text-green-600" : "text-red-600"}>
              {quantitiesMatch ? t("Quantities match") : t("Quantities must match")}
            </div>
          </div>
          <Button
            className="mt-4 w-full thumb-bar"
            disabled={!quantitiesMatch || issue.isPending || !eventsLoaded || !issuedBatchesLoaded}
            onClick={() => issue.mutate()}
          >
            {issue.isPending ? t("Issuing…") : t("ISSUE TO DRYER")}
          </Button>
        </Card>
      </TabsContent>
      <TabsContent value="active-batches" className="space-y-4">
        {activeBatches.length ? (
          activeBatches.map((batch) => renderBatch(batch, false))
        ) : (
          <Card className="p-6 text-center text-sm text-muted-foreground">{t("No active batches")}</Card>
        )}
      </TabsContent>
      <TabsContent value="transferred-batches" className="space-y-4">
        {transferredBatches.length || cleanTransferredBatches.length ? (
          <>
            {transferredBatches.map((batch) => renderBatch(batch, true))}
            {cleanTransferredBatches.map((batch) => renderBatch(batch, true))}
          </>
        ) : (
          <Card className="p-6 text-center text-sm text-muted-foreground">
            {t("No transferred batches")}
          </Card>
        )}
      </TabsContent>
      <Dialog
        open={Boolean(analysisBatch)}
        onOpenChange={(open) => !open && setAnalysisBatch(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("DRY ANALYSIS")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Label>{t("Analysis Stage")}</Label>
            <select
              className="w-full rounded border p-2"
              value={analysis.stage}
              onChange={(event) => setAnalysis({ ...analysis, stage: event.target.value })}
            >
              <option value="before">{t("Before Drying")}</option>
              <option value="during">{t("During Drying")}</option>
              <option value="after">{t("After Drying")}</option>
            </select>
            {(["broken", "rice", "discolour_grain", "moisture"] as const).map((field) => (
              <div key={field}>
                <Label className="text-xs">
                  {field === "discolour_grain"
                    ? t("Discolour Grain")
                    : t(field[0].toUpperCase() + field.slice(1))}{" "}
                  (%)
                </Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={analysis[field]}
                  onChange={(event) => setAnalysis({ ...analysis, [field]: event.target.value })}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAnalysisBatch(null)}>
              {t("Cancel")}
            </Button>
            <Button disabled={saveAnalysis.isPending} onClick={() => saveAnalysis.mutate()}>
              {saveAnalysis.isPending ? t("Saving…") : t("SAVE")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
