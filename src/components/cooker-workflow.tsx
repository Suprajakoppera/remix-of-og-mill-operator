/* eslint-disable @typescript-eslint/no-explicit-any */
import { useContext, useEffect, useMemo, useState } from "react";
import {
  CookerEquipmentContext,
  equipmentProcessDone,
  equipmentWords,
  useEquipmentWords,
  type CookerEquipment,
} from "@/lib/cooker-equipment";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { StorageActivityCard } from "@/components/storage-activity-card";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useStorageRecentActivity,
  type StorageRecentActivity,
} from "@/lib/storage-recent-activity";
import { qtl, sentenceCaseProcess } from "@/lib/format";
import { buildPaddyEntries } from "@/lib/inventory";
import { BatchHistory } from "@/components/batch-history";
import { toast } from "sonner";
import { CookerAnalysisDialog } from "@/components/cooker-analysis-dialog";
import {
  getStatusTone,
  isStorageLocationHolding,
  STATUS_TONE_CLASSES,
} from "@/lib/storage-activity";
import { QuickFillChips } from "@/components/quick-fill-chips";
import { matchSourceQuantity } from "@/lib/quick-fill";
import { useLanguage } from "@/lib/language";
import { getIntlLocale } from "@/lib/language-settings";

function duration(
  start: string | null | undefined,
  end: string | null | undefined,
  now = Date.now(),
) {
  if (!start) return "00:00:00";
  const seconds = Math.max(
    0,
    Math.floor(((end ? new Date(end).getTime() : now) - new Date(start).getTime()) / 1000),
  );
  const hours = Math.floor(seconds / 3600)
    .toString()
    .padStart(2, "0");
  const minutes = Math.floor((seconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const remaining = (seconds % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}:${remaining}`;
}

function runDurationSeconds(run: any, now = Date.now()) {
  if (!run?.started_at) return 0;
  const end = run.ended_at ? new Date(run.ended_at).getTime() : now;
  return Math.max(0, Math.floor((end - new Date(run.started_at).getTime()) / 1000));
}

function cookerRuntimeSeconds(operation: any, now = Date.now()) {
  return (operation?.cooker_runs ?? []).reduce(
    (total: number, run: any) => total + runDurationSeconds(run, now),
    0,
  );
}

function formatDurationSeconds(seconds: number) {
  return duration("1970-01-01T00:00:00.000Z", new Date(seconds * 1000).toISOString()).toString();
}

function operationMetadata(operation: any) {
  const batch = Array.isArray(operation?.paddy_batches)
    ? operation.paddy_batches.find(Boolean)
    : operation?.paddy_batches;
  return {
    variety: operation?.source_variety || batch?.variety || "",
    process: operation?.process ? sentenceCaseProcess(operation.process) : "",
  };
}

// "mill_paddy_silo" → "Mill Paddy Silo"
function placeTypeLabel(type: string | null | undefined) {
  return String(type || "")
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function paddyIssueBatch(issue: any) {
  return Array.isArray(issue?.paddy_batches)
    ? issue.paddy_batches.find(Boolean)
    : issue?.paddy_batches;
}

function sourceBatchRecord(source: any) {
  if (!source) return null;

  const sourceItem = source?.sourceItem ?? source;
  const nestedPlantBatches =
    sourceItem?.plant_batches ??
    source?.plant_batches ??
    sourceItem?.plant_batch ??
    source?.plant_batch ??
    [];

  const fromPaddyIssue = paddyIssueBatch(sourceItem) || paddyIssueBatch(source);
  if (fromPaddyIssue) return fromPaddyIssue;

  const directPlantBatchId =
    sourceItem?.plant_batch_id ||
    source?.plant_batch_id ||
    sourceItem?.plant_batches?.id ||
    source?.plant_batches?.id ||
    sourceItem?.plant_batch?.id ||
    source?.plant_batch?.id ||
    sourceItem?.batch_id ||
    source?.batch_id ||
    null;

  const plantBatches = Array.isArray(nestedPlantBatches)
    ? nestedPlantBatches
    : nestedPlantBatches
      ? [nestedPlantBatches]
      : [];

  if (directPlantBatchId != null) {
    const exactMatch = plantBatches.find(
      (batch: any) => String(batch?.id ?? "") === String(directPlantBatchId),
    );
    if (exactMatch) return exactMatch;
  }

  if (plantBatches.length === 1) return plantBatches[0];
  return null;
}

function sourcePlantBatchNumber(source: any, plantBatches: any[]) {
  const sourceItem = source?.sourceItem ?? source;

  const directNumber =
    sourceItem?.plant_batch_number ??
    source?.plant_batch_number ??
    sourceItem?.plant_batches?.plant_batch_number ??
    source?.plant_batches?.plant_batch_number ??
    (Array.isArray(sourceItem?.plant_batches)
      ? sourceItem.plant_batches[0]?.plant_batch_number
      : null) ??
    (Array.isArray(source?.plant_batches) ? source.plant_batches[0]?.plant_batch_number : null) ??
    sourceItem?.plant_batch?.plant_batch_number ??
    source?.plant_batch?.plant_batch_number ??
    null;

  if (directNumber != null) return directNumber;

  const plantBatchId =
    sourceItem?.plant_batch_id ||
    source?.plant_batch_id ||
    sourceItem?.plant_batches?.id ||
    source?.plant_batches?.id ||
    sourceItem?.plant_batch?.id ||
    source?.plant_batch?.id ||
    sourceItem?.batch_id ||
    source?.batch_id ||
    null;

  if (plantBatchId) {
    const exactMatch = plantBatches.find((batch: any) => String(batch.id) === String(plantBatchId));
    if (exactMatch?.plant_batch_number != null) return exactMatch.plant_batch_number;
  }

  const paddyBatchId =
    sourceItem?.paddy_batch_id ||
    source?.paddy_batch_id ||
    sourceItem?.paddy_batches?.id ||
    source?.paddy_batches?.id ||
    sourceItem?.paddy_batch?.id ||
    source?.paddy_batch?.id ||
    null;

  if (paddyBatchId) {
    const matches = plantBatches.filter(
      (batch: any) => String(batch.paddy_batch_id) === String(paddyBatchId),
    );
    if (matches.length > 0) {
      const exactBatch = matches.find(
        (batch: any) =>
          String(batch.id) === String(sourceItem?.plant_batch_id || source?.plant_batch_id),
      );
      if (exactBatch?.plant_batch_number != null) return exactBatch.plant_batch_number;
      const newest = matches
        .filter((batch: any) => batch.plant_batch_number != null)
        .sort((a: any, b: any) => Number(b.plant_batch_number) - Number(a.plant_batch_number))[0];
      if (newest?.plant_batch_number != null) return newest.plant_batch_number;
    }
  }

  const directPlantBatch =
    sourceItem?.plant_batches && Array.isArray(sourceItem.plant_batches)
      ? sourceItem.plant_batches[0]
      : sourceItem?.plant_batches || source?.plant_batches || null;

  if (directPlantBatch?.plant_batch_number != null) return directPlantBatch.plant_batch_number;

  return null;
}

function sourceBatchId(source: any) {
  return (
    source?.source_batch_id ||
    source?.batch_id ||
    source?.plant_batch_id ||
    source?.dried_plant_batch_id ||
    null
  );
}

function firstRelation(value: any) {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

function cookerSourceRows(operation: any, silos: any[], plantBatches: any[] = []) {
  const sources = Array.isArray(operation?.cooker_operation_sources)
    ? operation.cooker_operation_sources
    : [];
  if (sources.length > 0) {
    return sources.map((source: any, index: number) => {
      const enrichedSource = {
        ...source,
        plant_batch_id: source.plant_batch_id || operation?.plant_batch_id || null,
        plant_batches: source.plant_batches ?? operation?.plant_batches ?? null,
        paddy_batch_id: source.paddy_batch_id || operation?.paddy_batch_id || null,
      };
      const batch = sourceBatchRecord(enrichedSource);
      return {
        sourceKey:
          source.id != null && source.id !== ""
            ? String(source.id)
            : `${source.source_paddy_silo_id ?? "source"}-${enrichedSource.plant_batch_id ?? source.dried_plant_batch_id ?? "batch"}-${index}`,
        label: source.label || `Silo ${index + 1}`,
        name:
          silos.find((silo: any) => String(silo.id) === String(source.source_paddy_silo_id))
            ?.name || "Paddy Silo",
        plantBatchId: enrichedSource.plant_batch_id || null,
        batchNumber: batch?.batch_number || "—",
        plantBatchNumber: sourcePlantBatchNumber(enrichedSource, plantBatches),
        variety: batch?.variety || operation?.source_variety || "",
        process: source.process || operation?.process || operation?.source_process || "",
        quantity: source.quantity,
        driedPlantBatchId: source.dried_plant_batch_id || null,
      };
    });
  }
  const batch = sourceBatchRecord(operation);
  return [
    {
      label: "Silo 1",
      name:
        silos.find((silo: any) => String(silo.id) === String(operation?.source_paddy_silo_id))
          ?.name || "Paddy Silo",
      plantBatchId: operation?.plant_batch_id || null,
      batchNumber: batch?.batch_number || "—",
      plantBatchNumber: sourcePlantBatchNumber(operation, plantBatches),
      variety: batch?.variety || operation?.source_variety || "",
      process: operation?.process || operation?.source_process || "",
      quantity: operation?.quantity,
      driedPlantBatchId: operation?.dried_plant_batch_id || null,
      sourceKey: "legacy-source",
    },
  ];
}

function formatCookerActivity(activity: StorageRecentActivity | null, operation: any) {
  if (!activity) return null;
  const { variety, process } = operationMetadata(operation);
  const eventVariety = variety;
  const eventProcess = process;
  const quantity =
    activity.quantity == null ? "—" : `${qtl(activity.quantity)} ${activity.unit || "qtl"}`;
  if (activity.eventType === "cooking_started" || activity.eventType === "cooking_completed") {
    return {
      ...activity,
      label: `Cooking — Total Run Time: ${duration(operation?.cooking_started_at, operation?.cooking_completed_at)}`,
    };
  }
  if (["loaded", "unloaded", "loading_started", "unloading_started"].includes(activity.eventType)) {
    const phase = activity.eventType.includes("unload") ? "Unloading" : "Loading";
    return {
      ...activity,
      label: `${phase} — ${quantity} — ${eventVariety} — ${eventProcess}`,
      metadata: {
        ...activity.metadata,
        variety: eventVariety,
        process: eventProcess,
      },
    };
  }
  return activity;
}

function CookerCard({
  cooker,
  operations,
  sourceSilos,
  plantBatches = [],
  holdingEntries = [],
  dryerRuns = [],
  operationId,
  onRefresh,
  selectable = false,
  selected = false,
  onSelect,
}: {
  cooker: any;
  operations: any[];
  sourceSilos: any[];
  plantBatches?: any[];
  holdingEntries?: any[];
  dryerRuns?: any[];
  operationId?: string;
  onRefresh: () => void;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const { t } = useLanguage();
  const [flipped, setFlipped] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [pendingRpc, setPendingRpc] = useState<string | null>(null);
  const equipment = useContext(CookerEquipmentContext);
  const w = useEquipmentWords();
  // Cookers only steam; boilers only boil.
  const cycleProcessDone = equipmentProcessDone(equipment);
  const [analysisDialogOpen, setAnalysisDialogOpen] = useState(false);
  const [targetDialogOpen, setTargetDialogOpen] = useState(false);
  const [targetHours, setTargetHours] = useState("0");
  const [targetMinutes, setTargetMinutes] = useState("30");
  const [targetSeconds, setTargetSeconds] = useState("0");
  // Only paddy whose transfer into the cooker is complete can be cooked.
  const currentHoldingEntries = holdingEntries.filter(
    (entry: any) =>
      String(entry.cooker_id) === String(cooker.id) &&
      entry.status === "open" &&
      Boolean(entry.transferred_at),
  );
  const currentOperations = operations
    .filter(
      (operation) =>
        String(operation.cooker_id) === String(cooker.id) &&
        (!operationId || String(operation.id) === String(operationId)) &&
        ["issued", "cooking", "completed", "unloading"].includes(operation.status),
    )
    .sort((a, b) => new Date(b.issued_at || 0).getTime() - new Date(a.issued_at || 0).getTime());
  const cookerDriedBatchIds = Array.from(
    new Set(
      currentOperations.flatMap((operation: any) =>
        (operation.cooker_operation_sources ?? [])
          .map((source: any) => source.dried_plant_batch_id)
          .filter(Boolean),
      ),
    ),
  );
  const { data: cookerDryerAnalysisRecords = [] } = useQuery({
    queryKey: ["cooker-card-dryer-analysis", cookerDriedBatchIds],
    enabled: cookerDriedBatchIds.length > 0,
    queryFn: async () =>
      (
        await supabase
          .from("analysis_records")
          .select("*")
          .in("dried_plant_batch_id", cookerDriedBatchIds)
          .order("created_at", { ascending: true })
      ).data ?? [],
  });
  const dryerAnalysisByBatchId = new Map<string, any[]>();
  (cookerDryerAnalysisRecords as any[]).forEach((record) => {
    const records = dryerAnalysisByBatchId.get(String(record.dried_plant_batch_id)) ?? [];
    records.push(record);
    dryerAnalysisByBatchId.set(String(record.dried_plant_batch_id), records);
  });
  const currentOperation = currentOperations[0] ?? null;
  const cookedBatch = firstRelation(currentOperation?.cooked_plant_batches);
  const outputBatch = currentOperation?.status === "issued" ? null : cookedBatch;
  const cookerPlantBatch = firstRelation(currentOperation?.cooker_plant_batches);
  const sourceRows =
    currentOperations.length > 0
      ? currentOperations.flatMap((operation: any) =>
          cookerSourceRows(operation, sourceSilos, plantBatches).map((source: any) => ({
            ...source,
            operationId: operation.id,
          })),
        )
      : currentHoldingEntries.map((entry: any) => ({
          name:
            sourceSilos.find((silo: any) => String(silo.id) === String(entry.source_silo_id))
              ?.name || "Paddy Silo",
          batchNumber:
            plantBatches.find((batch: any) => String(batch.id) === String(entry.plant_batch_id))
              ?.plant_batch_number || "—",
          plantBatchNumber: plantBatches.find(
            (batch: any) => String(batch.id) === String(entry.plant_batch_id),
          )?.plant_batch_number,
          plantBatchId: entry.plant_batch_id || null,
          variety: "",
          process: entry.process || "",
          quantity: entry.quantity,
          operationId: null,
        }));
  const cookingBatchNumber =
    cookerPlantBatch?.batch_number ??
    currentOperation?.plant_batches?.plant_batch_number ??
    sourceRows[0]?.plantBatchNumber ??
    null;
  const displayBatch = outputBatch ?? cookerPlantBatch;
  const analysisBatch =
    currentOperation?.status === "issued"
      ? cookerPlantBatch
      : currentOperation?.status === "cooking"
        ? cookerPlantBatch
        : (cookedBatch ?? cookerPlantBatch);
  const analysisIsCombined = currentOperation?.status === "issued";
  const sourceSilo = sourceSilos.find(
    (silo: any) => String(silo.id) === String(currentOperation?.source_paddy_silo_id),
  );
  const cookerAnalysisByOperationId = new Map<string, any[]>();
  currentOperations.forEach((operation: any) => {
    const records = [
      ...(operation.cooker_analysis_records ?? []),
      ...(firstRelation(operation.cooker_plant_batches)?.cooker_analysis_records ?? []),
    ];
    cookerAnalysisByOperationId.set(String(operation.id), records);
  });
  const combinedAnalysisRecords = (["before", "during", "after"] as const)
    .map((stage) => {
      const sourceAnalyses = sourceRows
        .map((source: any) => {
          const records = (cookerAnalysisByOperationId.get(String(source.operationId)) ?? [])
            .filter((record: any) => record.stage === stage)
            .filter((record: any) => record.analysis_scope !== "combined")
            .sort(
              (a: any, b: any) =>
                new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime(),
            );
          return { quantity: Number(source.quantity ?? 0), record: records[0] };
        })
        .filter(({ quantity, record }) => quantity > 0 && record);
      if (sourceAnalyses.length === 0) return null;

      const fields = ["broken", "rice", "discolour_grain", "moisture"] as const;
      const combined = Object.fromEntries(
        fields.map((field) => {
          const values = sourceAnalyses.filter(({ record }) => record[field] != null);
          const totalQuantity = values.reduce((sum, item) => sum + item.quantity, 0);
          const weightedTotal = values.reduce(
            (sum, item) => sum + Number(item.record[field]) * item.quantity,
            0,
          );
          return [
            field,
            totalQuantity > 0 ? Math.round((weightedTotal / totalQuantity) * 10) / 10 : null,
          ];
        }),
      );
      return { id: `combined-${stage}`, stage, ...combined, manual: false };
    })
    .filter(Boolean);
  const manualCombinedAnalysisRecords = Array.from(
    new Map(
      currentOperations
        .flatMap((operation: any) => [
          ...(operation.cooker_analysis_records ?? []),
          ...(firstRelation(operation.cooker_plant_batches)?.cooker_analysis_records ?? []),
          ...(firstRelation(operation.cooked_plant_batches)?.cooker_analysis_records ?? []),
        ])
        .filter((record: any) => record.analysis_scope === "combined")
        .map((record: any) => [record.id, { ...record, manual: true }]),
    ).values(),
  );
  const cookedBatchAnalysisRecords = currentOperations.flatMap((operation: any) => {
    const cookedBatch = firstRelation(operation.cooked_plant_batches);
    return (cookedBatch?.cooker_analysis_records ?? []).map((record: any) => ({
      ...record,
      plantBatchNumber: cookedBatch.batch_number,
    }));
  });
  const displayedAnalysisRecords = [
    ...combinedAnalysisRecords,
    ...manualCombinedAnalysisRecords,
    ...cookedBatchAnalysisRecords,
  ];
  const cookerRunHistory = (currentOperation?.cooker_runs ?? [])
    .slice()
    .sort(
      (a: any, b: any) =>
        new Date(a.started_at || 0).getTime() - new Date(b.started_at || 0).getTime(),
    );
  const displayOperation = currentOperation;
  const cookerIsRunning = displayOperation?.status === "cooking";
  const cookerStatusLabel = cookerIsRunning ? "RUNNING" : "OFF";
  const cookerAnalysisStage =
    displayOperation?.status === "cooking"
      ? "during"
      : ["completed", "unloading"].includes(displayOperation?.status)
        ? "after"
        : "before";
  const activeCookerRun = cookerRunHistory.find((run: any) => !run.ended_at) ?? null;
  const lastCookerRun = cookerRunHistory[cookerRunHistory.length - 1] ?? null;
  const cookerStartedAt = activeCookerRun?.started_at ?? lastCookerRun?.started_at ?? null;
  const cookerEndedAt = cookerIsRunning ? null : (lastCookerRun?.ended_at ?? null);
  const { activities } = useStorageRecentActivity([String(cooker.id)]);
  const recentActivity = formatCookerActivity(
    activities[String(cooker.id)] ?? null,
    displayOperation,
  );
  const operationMeta = operationMetadata(displayOperation);
  const metadata = outputBatch
    ? {
        variety: outputBatch.variety || operationMeta.variety,
        process: outputBatch.process || operationMeta.process,
      }
    : operationMeta;
  const isCooking = displayOperation?.status === "cooking";
  const isUnloading = displayOperation?.status === "unloading";
  const hasActiveCookerRun = cookerRunHistory.some((run: any) => !run.ended_at);
  const cardActivity = isCooking
    ? w("Cooking")
    : isUnloading
      ? "Unloading"
      : displayOperation?.status === "issued" && !displayOperation.transfer_completed_at
        ? "Loading"
        : cooker.activity_status || "Holding";
  const cardStatusLabel =
    displayOperation?.status === "issued" && displayOperation.transfer_completed_at
      ? "HOLDING"
      : displayOperation
        ? displayOperation.status.toUpperCase()
        : "OFF";
  useEffect(() => {
    if (!isCooking && !hasActiveCookerRun) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveCookerRun, isCooking]);
  const runtimeSeconds = cookerRuntimeSeconds(displayOperation, now);
  const totalCookTimeSeconds =
    cookerRunHistory.length > 0
      ? runtimeSeconds
      : displayOperation?.cooking_started_at
        ? Math.max(
            0,
            Math.floor(
              ((displayOperation.cooking_completed_at
                ? new Date(displayOperation.cooking_completed_at).getTime()
                : now) -
                new Date(displayOperation.cooking_started_at).getTime()) /
                1000,
            ),
          )
        : 0;
  const steamRuntimeSeconds = cookerRunHistory
    .filter((run: any) => run.process_done === "steam")
    .reduce((total: number, run: any) => total + runDurationSeconds(run, now), 0);
  const boiledRuntimeSeconds = cookerRunHistory
    .filter((run: any) => run.process_done === "boiled")
    .reduce((total: number, run: any) => total + runDurationSeconds(run, now), 0);
  const inventory =
    currentOperations.length > 0
      ? currentOperations.map((operation) => {
          const operationMetadataValue = operationMetadata(operation);
          return {
            id: String(operation.id),
            quantity: Number(operation.quantity ?? 0),
            variety: operationMetadataValue.variety || sourceRows[0]?.variety || "—",
            processStage: operationMetadataValue.process || sourceRows[0]?.process || "—",
            sourceLabel: outputBatch
              ? w(`Cooking Batch ${cookerPlantBatch?.batch_number ?? outputBatch.batch_number}`)
              : sourceRows.map((source: any) => source.batchNumber).join(", "),
            lotNumber: "—",
            loadedAt: operation.issued_at,
            historyBatchId: String(operation.id),
            historyIncludeCurrent: false,
          };
        })
      : currentHoldingEntries.map((entry: any) => ({
          id: String(entry.plant_batch_id),
          quantity: Number(entry.quantity ?? 0),
          variety:
            plantBatches.find((batch: any) => String(batch.id) === String(entry.plant_batch_id))
              ?.variety || "—",
          processStage:
            sentenceCaseProcess(
              plantBatches.find((batch: any) => String(batch.id) === String(entry.plant_batch_id))
                ?.process,
            ) || "—",
          sourceLabel: `Plant Batch ${
            plantBatches.find((batch: any) => String(batch.id) === String(entry.plant_batch_id))
              ?.plant_batch_number ?? "—"
          }`,
          lotNumber: "—",
          loadedAt: entry.entered_at,
          // Waiting to be cooked: carry the drying and cooking it has already had.
          historyBatchId: String(entry.plant_batch_id),
          historyIncludeCurrent: false,
        }));

  const callOperation = async (rpc: string, requestedTargetSeconds?: number | null) => {
    if (!displayOperation && rpc !== "start_cooking") return;
    if (rpc === "start_cooking" && requestedTargetSeconds === undefined) {
      setTargetHours("0");
      setTargetMinutes(cycleProcessDone === "steam" ? "30" : "10");
      setTargetSeconds("0");
      setTargetDialogOpen(true);
      return;
    }
    if (rpc === "start_cooking") setTargetDialogOpen(false);
    setPendingRpc(rpc);
    try {
      const operationId = displayOperation?.id;
      const rpcName = rpc === "start_cooking" ? "start_cooking_load" : rpc;

      const { error } = await supabase.rpc(rpcName, {
        ...(rpc === "start_cooking"
          ? {
              p_cooker_id: cooker.id,
              p_process_done: cycleProcessDone,
              p_target_duration_seconds: requestedTargetSeconds ?? null,
            }
          : {
              p_cooker_operation_id: operationId,
            }),
      });
      if (error) throw error;

      toast.success(
        rpc === "start_cooking"
          ? w(`${cooker.name || w("Cooker")} started as one cooking batch`)
          : w("Cooking completed"),
      );
      onRefresh();
      setNow(Date.now());
    } catch (error: any) {
      toast.error(error?.message || `Failed to call ${rpc}`);
    } finally {
      setPendingRpc(null);
    }
  };

  const saveCardAnalysis = async (payload: {
    plantBatchId?: string;
    cookerPlantBatchId?: string;
    cookedPlantBatchId?: string;
    cookerOperationId?: string | null;
    combined?: boolean;
    stage: "before" | "during" | "after";
    broken: number | null;
    rice: number | null;
    discolourGrain: number | null;
    moisture: number | null;
  }) => {
    try {
      setPendingRpc("record_cooker_analysis");
      if (payload.plantBatchId) {
        const { error } = await supabase.from("cooker_analysis_records").insert({
          cooker_plant_batch_id: null,
          cooked_plant_batch_id: null,
          cooker_operation_id: null,
          pending_load_key: `plant-batch:${payload.plantBatchId}`,
          stage: "before",
          broken: payload.broken,
          rice: payload.rice,
          discolour_grain: payload.discolourGrain,
          moisture: payload.moisture,
          analysis_scope: "individual",
        });
        if (error) throw error;
        toast.success(w("Before Cooking analysis saved"));
        onRefresh();
        setAnalysisDialogOpen(false);
        return;
      }
      const { error } = await supabase.from("cooker_analysis_records").insert({
        cooker_plant_batch_id: payload.cookerPlantBatchId ?? null,
        cooked_plant_batch_id: payload.cookedPlantBatchId ?? null,
        cooker_operation_id: payload.cookerOperationId ?? null,
        stage: payload.stage,
        broken: payload.broken,
        rice: payload.rice,
        discolour_grain: payload.discolourGrain,
        moisture: payload.moisture,
        remaining: null,
        analysis_scope: payload.combined ? "combined" : "individual",
      });
      if (error) throw error;
      toast.success(w("Cooker analysis saved"));
      onRefresh();
      setAnalysisDialogOpen(false);
    } catch (error: any) {
      toast.error(error?.message || w("Failed to save Cooker analysis"));
    } finally {
      setPendingRpc(null);
    }
  };

  return (
    <div className="relative h-[560px] max-sm:h-[600px] w-full [perspective:1200px]">
      <div
        className={`relative h-full w-full rounded-xl transition-transform duration-400 [transform-style:preserve-3d] ${flipped ? "[transform:rotateY(180deg)]" : ""}`}
      >
        <div
          className={`absolute inset-0 overflow-y-auto rounded-xl p-2 ${STATUS_TONE_CLASSES[getStatusTone({ activity: cardActivity, quantity: cooker.quantity, placeType: equipment })]} ${flipped ? "pointer-events-none z-0 opacity-0 invisible" : "pointer-events-auto z-10 opacity-100 visible"}`}
          style={{ backfaceVisibility: "hidden" }}
        >
          <div className="flex h-full flex-col gap-2">
            <StorageActivityCard
              id={String(cooker.id)}
              name={cooker.name}
              type={w("Cooker")}
              quantity={Number(cooker.quantity ?? 0)}
              capacity={cooker.capacity}
              processes={metadata.process !== "—" ? [metadata.process] : []}
              varieties={metadata.variety !== "—" ? [metadata.variety] : []}
              inventory={inventory}
              emptyMetadataLabel=""
              emptyActivityLabel={displayOperation ? null : "—"}
              activity={cardActivity}
              recentActivityOverride={recentActivity}
              viewMode="graphics"
              siloGraphicType={equipment}
              graphicHeight="h-[170px]"
              graphicWidth="w-[110px]"
              total_run_time_seconds={displayOperation ? totalCookTimeSeconds : null}
            />
            <div className="flex-1 rounded-md border border-slate-200 bg-slate-50 p-2 text-[11px] space-y-2">
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span>{w("PHYSICAL COOKER")}</span>
                <span className="font-semibold">{cardStatusLabel}</span>
              </div>
              <div className="mt-2 space-y-1">
                <div>
                  <span className="text-muted-foreground">{w("First Cook Started:")}</span>{" "}
                  {displayOperation?.cooking_started_at
                    ? new Date(displayOperation.cooking_started_at).toLocaleString(getIntlLocale())
                    : "—"}
                </div>
                <div>
                  <span className="text-muted-foreground">{w("Last Cook Ended:")}</span>{" "}
                  {displayOperation?.cooking_completed_at
                    ? new Date(displayOperation.cooking_completed_at).toLocaleString(
                        getIntlLocale(),
                      )
                    : "—"}
                </div>
                <div>
                  <span className="text-muted-foreground">{w("Total Cook Time:")}</span>{" "}
                  {displayOperation ? formatDurationSeconds(totalCookTimeSeconds) : "—"}
                </div>
                {equipment !== "boiler" && (
                  <div>
                    <span className="text-muted-foreground">Steam Time:</span>{" "}
                    {displayOperation
                      ? duration(
                          "1970-01-01T00:00:00.000Z",
                          new Date(steamRuntimeSeconds * 1000).toISOString(),
                        )
                      : "—"}
                  </div>
                )}
                {(equipment === "boiler" || boiledRuntimeSeconds > 0) && (
                  <div>
                    <span className="text-muted-foreground">Boil Time:</span>{" "}
                    {displayOperation
                      ? duration(
                          "1970-01-01T00:00:00.000Z",
                          new Date(boiledRuntimeSeconds * 1000).toISOString(),
                        )
                      : "—"}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-auto flex gap-2">
              {selectable && (
                <Button
                  type="button"
                  size="sm"
                  variant={selected ? "default" : "outline"}
                  className="min-w-[92px] thumb-bar"
                  data-no-card-flip="true"
                  aria-pressed={selected}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onSelect?.();
                  }}
                >
                  {selected ? "✓ SELECTED" : "SELECT"}
                </Button>
              )}
              {!selectable && displayOperation?.status === "cooking" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    className="bg-red-600 hover:bg-red-700 thumb-bar"
                    disabled={pendingRpc !== null}
                    data-no-card-flip="true"
                    onClick={(event) => {
                      event.stopPropagation();
                      void callOperation("stop_cooking");
                    }}
                  >
                    {pendingRpc === "stop_cooking" ? "Saving…" : w("OFF COOKER")}
                  </Button>
                </>
              )}
              {!selectable &&
                ((displayOperation?.transfer_completed_at &&
                  displayOperation.status !== "cooking") ||
                  (!displayOperation && currentHoldingEntries.length > 0)) && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1 bg-green-600 hover:bg-green-700 thumb-bar"
                      disabled={pendingRpc !== null}
                      data-no-card-flip="true"
                      onClick={(event) => {
                        event.stopPropagation();
                        void callOperation("start_cooking");
                      }}
                    >
                      {pendingRpc === "start_cooking" ? "Saving…" : w("START COOKER")}
                    </Button>
                  </div>
                )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto thumb-bar"
                data-no-card-flip="true"
                onClick={(event) => {
                  event.stopPropagation();
                  setFlipped(true);
                }}
              >
                VIEW BATCH
              </Button>
            </div>
          </div>
        </div>
        <div
          className={`absolute inset-0 rounded-xl border border-border bg-white p-3 ${flipped ? "pointer-events-auto z-30 opacity-100 visible" : "pointer-events-none z-0 opacity-0 invisible"}`}
          style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}
        >
          <div className="flex h-full flex-col">
            <div className="text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {w("Cooker Operation")}
            </div>
            {displayOperation ? (
              <div className="mt-2 flex flex-1 flex-col space-y-3 overflow-y-auto pr-1 text-sm">
                <div className="text-center text-[11px] font-semibold uppercase tracking-wide text-foreground">
                  {w("COOKING BATCH")} {cookingBatchNumber ?? "—"}
                </div>
                <div
                  className="min-h-0 max-h-[180px] flex-none space-y-2 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-[11px]"
                  style={{ order: 3 }}
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Plant Batches
                  </div>
                  <div className="mt-2 space-y-1">
                    {sourceRows.map((source: any, index: number) => (
                      <div
                        key={`${source.operationId}-${source.name}-${index}`}
                        className="rounded border border-slate-300 bg-white p-1 text-[10px]"
                      >
                        <div className="font-semibold">
                          {source.plantBatchNumber != null ? `PB${source.plantBatchNumber}` : "PB—"}
                        </div>
                        <div>Source: {source.name || "—"}</div>
                        <div>Qty: {qtl(source.quantity || 0)}</div>
                        <div>Process: {sentenceCaseProcess(source.process) || "—"}</div>
                        <div>Variety: {source.variety || "—"}</div>
                        {(cookerAnalysisByOperationId.get(String(source.operationId)) ?? []).filter(
                          (record: any) =>
                            record.stage === "before" && record.analysis_scope !== "combined",
                        ).length > 0 && (
                          <div className="mt-2 overflow-x-auto border-t border-amber-200 pt-2">
                            <div className="font-semibold uppercase tracking-wide">
                              {w("Before Cooking Analysis")}
                            </div>
                            <table className="mt-1 w-full border-collapse text-[10px]">
                              <thead>
                                <tr className="border-b border-amber-200">
                                  <th className="py-1 text-left font-semibold">Broken</th>
                                  <th className="py-1 text-left font-semibold">Rice</th>
                                  <th className="py-1 text-left font-semibold">Discolour</th>
                                  <th className="py-1 text-left font-semibold">Moisture</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(cookerAnalysisByOperationId.get(String(source.operationId)) ?? [])
                                  .filter(
                                    (record: any) =>
                                      record.stage === "before" &&
                                      record.analysis_scope !== "combined",
                                  )
                                  .map((record: any) => (
                                    <tr key={record.id} className="border-b border-amber-100">
                                      <td className="py-1">
                                        {record.broken != null ? `${record.broken}%` : "—"}
                                      </td>
                                      <td className="py-1">
                                        {record.rice != null ? `${record.rice}%` : "—"}
                                      </td>
                                      <td className="py-1">
                                        {record.discolour_grain != null
                                          ? `${record.discolour_grain}%`
                                          : "—"}
                                      </td>
                                      <td className="py-1">
                                        {record.moisture != null ? `${record.moisture}%` : "—"}
                                      </td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex-none" style={{ order: 4 }}>
                  <BatchHistory batchId={displayOperation.id} />
                </div>
                <div
                  className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px]"
                  style={{ order: 1 }}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {w("COOKER BATCH ANALYSIS")}
                    </div>
                    {(displayBatch?.id || currentOperation?.id) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-no-card-flip="true"
                        data-analysis-dialog-trigger="true"
                        data-testid="open-cooker-analysis"
                        className="relative z-50 pointer-events-auto"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setAnalysisDialogOpen(true);
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setAnalysisDialogOpen(true);
                        }}
                        disabled={pendingRpc !== null}
                      >
                        + ADD ANALYSIS
                      </Button>
                    )}
                  </div>
                  {displayedAnalysisRecords.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-[10px]">
                        <thead>
                          <tr className="border-b border-slate-300">
                            <th className="py-1 pr-2 text-left">Stage</th>
                            <th className="py-1 pr-2 text-left">Batch</th>
                            <th className="py-1 pr-2 text-left">Broken</th>
                            <th className="py-1 pr-2 text-left">Rice</th>
                            <th className="py-1 pr-2 text-left">Discolour Grain</th>
                            <th className="py-1 pr-2 text-left">Moisture</th>
                            <th className="py-1 text-left">Recorded</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayedAnalysisRecords.map((record: any) => (
                            <tr key={record.id} className="border-b border-slate-200">
                              <td className="py-1 pr-2">
                                {record.stage === "before"
                                  ? w("Before Cooking")
                                  : record.stage === "during"
                                    ? w("During Cooking")
                                    : w("After Cooking")}
                              </td>
                              <td className="py-1 pr-2">
                                {record.analysis_scope === "combined"
                                  ? w("Combined Cooker Analysis")
                                  : record.cooker_plant_batch_id
                                    ? w(`Cooking Batch ${cookerPlantBatch?.batch_number ?? "—"}`)
                                    : w(`Cooking Batch ${cookerPlantBatch?.batch_number ?? "—"}`)}
                              </td>
                              <td className="py-1 pr-2">
                                {record.broken != null ? `${record.broken}%` : "—"}
                              </td>
                              <td className="py-1 pr-2">
                                {record.rice != null ? `${record.rice}%` : "—"}
                              </td>
                              <td className="py-1 pr-2">
                                {record.discolour_grain != null
                                  ? `${record.discolour_grain}%`
                                  : "—"}
                              </td>
                              <td className="py-1 pr-2">
                                {record.moisture != null ? `${record.moisture}%` : "—"}
                              </td>
                              <td className="py-1">
                                {record.created_at
                                  ? new Date(record.created_at).toLocaleString(getIntlLocale())
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-muted-foreground">No analysis recorded</div>
                  )}
                </div>
                {cookerRunHistory.length > 0 && (
                  <div
                    className="rounded border border-slate-200 bg-slate-50 p-2"
                    style={{ order: 2 }}
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {w("COOKER RUN HISTORY")}
                    </div>
                    <div className="mt-2 space-y-2">
                      {cookerRunHistory.map((operation: any, index: number) => (
                        <div
                          key={operation.id}
                          className="rounded border border-slate-300 bg-white p-2 text-[10px]"
                        >
                          <div>Cycle {index + 1}</div>
                          <div>
                            Started:{" "}
                            {operation.started_at
                              ? new Date(operation.started_at).toLocaleString(getIntlLocale())
                              : "—"}
                          </div>
                          <div>
                            Ended:{" "}
                            {operation.ended_at
                              ? new Date(operation.ended_at).toLocaleString(getIntlLocale())
                              : "—"}
                          </div>
                          <div>Duration: {duration(operation.started_at, operation.ended_at)}</div>
                          <div>Process Done: {operation.process_done || "—"}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
                <div>{w("Current Cooker Batch")}</div>
                <div>Batch: —</div>
                <div>Variety: —</div>
                <div>Process: —</div>
              </div>
            )}
            <div className="mt-3 flex justify-center">
              <Button className="thumb-bar"
                type="button"
                size="sm"
                variant="outline"
                data-no-card-flip="true"
                onClick={(event) => {
                  event.stopPropagation();
                  setFlipped(false);
                }}
              >
                {w("BACK TO COOKER")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <CookerAnalysisDialog
        open={analysisDialogOpen}
        onOpenChange={setAnalysisDialogOpen}
        initialStage={cookerAnalysisStage}
        cookerBatch={
          analysisBatch?.plantBatchId
            ? {
                plantBatchId: analysisBatch.plantBatchId,
                batchNumber: analysisBatch.batchNumber,
                batchType: "plant",
                beforeOnly: true,
              }
            : currentOperation?.status === "issued" && !(currentOperation?.cooker_runs ?? []).length
              ? sourceRows.find((source: any) => source.plantBatchId)
                ? {
                    plantBatchId: sourceRows.find((source: any) => source.plantBatchId)
                      ?.plantBatchId,
                    batchNumber: sourceRows.find((source: any) => source.plantBatchId)
                      ?.plantBatchNumber,
                    batchType: "plant",
                    beforeOnly: true,
                  }
                : null
              : analysisBatch?.id
                ? {
                    id: analysisBatch.id,
                    batchNumber: analysisBatch.batch_number,
                    batchType: analysisBatch === cookedBatch ? "cooked" : "plant",
                    beforeOnly:
                      currentOperation?.status === "issued" &&
                      !(currentOperation?.cooker_runs ?? []).length,
                    combined: analysisIsCombined,
                  }
                : null
        }
        isSaving={pendingRpc === "record_cooker_analysis"}
        onSave={saveCardAnalysis}
      />
      <Dialog open={targetDialogOpen} onOpenChange={setTargetDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Set {cycleProcessDone === "steam" ? "Steam" : "Boil"} Target Time
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Target time (optional)</Label>
            <Input
              aria-label="Target duration"
              type="time"
              step="1"
              value={`${targetHours.padStart(2, "0")}:${targetMinutes.padStart(2, "0")}:${targetSeconds.padStart(2, "0")}`}
              onChange={(event) => {
                const [hours = "0", minutes = "0", seconds = "0"] = event.target.value.split(":");
                setTargetHours(hours);
                setTargetMinutes(minutes);
                setTargetSeconds(seconds);
              }}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              data-no-card-flip="true"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setTargetDialogOpen(false);
                void callOperation("start_cooking", null);
              }}
            >
              SKIP ALARM / START
            </Button>
            <Button type="button" variant="outline" onClick={() => setTargetDialogOpen(false)}>
              CANCEL
            </Button>
            <Button className="thumb-bar"
              type="button"
              onClick={() => {
                const hours = Number(targetHours);
                const minutes = Number(targetMinutes);
                const seconds = Number(targetSeconds);
                if (
                  !Number.isInteger(hours) ||
                  hours < 0 ||
                  !Number.isInteger(minutes) ||
                  minutes < 0 ||
                  minutes > 59 ||
                  !Number.isInteger(seconds) ||
                  seconds < 0 ||
                  seconds > 59 ||
                  hours * 3600 + minutes * 60 + seconds <= 0
                ) {
                  toast.error("Enter a valid target time greater than zero");
                  return;
                }
                setTargetDialogOpen(false);
                void callOperation("start_cooking", hours * 3600 + minutes * 60 + seconds);
              }}
            >
              {w("START COOKER")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type CookerTab = "issue-to-cooker" | "cooker" | "unload-to-silo";
type CookerUnloadDestinationCategory =
  | "paddy"
  | "mill_paddy"
  | "godown_silo"
  | "cooker"
  | "godown"
  | "rice"
  | "final_rice";

function readCookerUnloadSessionValue<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.sessionStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function CookerWorkflow({
  activeTab,
  onActiveTabChange,
  equipment = "cooker",
}: {
  activeTab?: CookerTab;
  onActiveTabChange?: (tab: CookerTab) => void;
  /** "boiler" shows the same steps for boilers, which boil instead of steam. */
  equipment?: CookerEquipment;
}) {
  const { t } = useLanguage();
  const w = (text: string) => equipmentWords(equipment, text);
  // Boilers keep their own half-filled forms, apart from the cooker ones.
  const sk = equipment === "boiler" ? "boiler:" : "";
  const queryClient = useQueryClient();
  const [internalTab, setInternalTab] = useState<CookerTab>("cooker");
  const [issueSubTab, setIssueSubTab] = useState("select-cooker");
  const [unloadSubTab, setUnloadSubTab] = useState("cooked-batches");
  const tab = activeTab ?? internalTab;
  const setTab = (nextTab: string) => {
    const cookerTab = nextTab as CookerTab;
    setInternalTab(cookerTab);
    onActiveTabChange?.(cookerTab);
  };
  const [sourceSiloIds, setSourceSiloIds] = useState<string[]>(() =>
    readCookerUnloadSessionValue(sk + "issue-cooker-source-silos", []),
  );
  const [sourceSiloQuantities, setSourceSiloQuantities] = useState<Record<string, string>>(() =>
    readCookerUnloadSessionValue(sk + "issue-cooker-source-quantities", {}),
  );
  const [cookerId, setCookerId] = useState(() =>
    readCookerUnloadSessionValue(sk + "issue-cooker-cooker", ""),
  );
  const [cookerQuantity, setCookerQuantity] = useState(() =>
    readCookerUnloadSessionValue(sk + "issue-cooker-quantity", ""),
  );
  const [batchId, setBatchId] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isIssuing, setIsIssuing] = useState(false);
  const [unloadOperationId, setUnloadOperationId] = useState(() =>
    readCookerUnloadSessionValue(sk + "cooker-unload-operation", ""),
  );
  const [selectedUnloadCookerId, setSelectedUnloadCookerId] = useState(() =>
    readCookerUnloadSessionValue(sk + "cooker-unload-cooker", ""),
  );
  const [unloadDestinationCategory, setUnloadDestinationCategory] =
    useState<CookerUnloadDestinationCategory>(() =>
      readCookerUnloadSessionValue<CookerUnloadDestinationCategory>(sk + "cooker-unload-category",
        "paddy",
      ),
    );
  const [destinationId, setDestinationId] = useState(() =>
    readCookerUnloadSessionValue(sk + "cooker-unload-destination", ""),
  );
  const [unloadQuantity, setUnloadQuantity] = useState(() =>
    readCookerUnloadSessionValue(sk + "cooker-unload-quantity", ""),
  );
  const [allocations, setAllocations] = useState<
    Array<{ destination_silo_id: string; quantity: string }>
  >(() => readCookerUnloadSessionValue(sk + "cooker-unload-allocations", []));
  const [isStartingUnload, setIsStartingUnload] = useState(false);
  const [isCompletingUnload, setIsCompletingUnload] = useState(false);
  const [isCompletingIssue, setIsCompletingIssue] = useState(false);
  const [isStartingCooking, setIsStartingCooking] = useState(false);
  const [analysisBatch, setAnalysisBatch] = useState<any>(null);
  const [isSavingAnalysis, setIsSavingAnalysis] = useState(false);

  useEffect(() => {
    if (
      sourceSiloIds.length === 0 &&
      Object.keys(sourceSiloQuantities).length === 0 &&
      !cookerId &&
      !cookerQuantity
    ) {
      window.sessionStorage.removeItem(sk + "issue-cooker-source-silos");
      window.sessionStorage.removeItem(sk + "issue-cooker-source-quantities");
      window.sessionStorage.removeItem(sk + "issue-cooker-cooker");
      window.sessionStorage.removeItem(sk + "issue-cooker-quantity");
      return;
    }
    window.sessionStorage.setItem(sk + "issue-cooker-source-silos", JSON.stringify(sourceSiloIds));
    window.sessionStorage.setItem(sk + "issue-cooker-source-quantities",
      JSON.stringify(sourceSiloQuantities),
    );
    window.sessionStorage.setItem(sk + "issue-cooker-cooker", JSON.stringify(cookerId));
    window.sessionStorage.setItem(sk + "issue-cooker-quantity", JSON.stringify(cookerQuantity));
  }, [sourceSiloIds, sourceSiloQuantities, cookerId, cookerQuantity]);

  useEffect(() => {
    const values: Record<string, unknown> = {
      "cooker-unload-operation": unloadOperationId,
      "cooker-unload-cooker": selectedUnloadCookerId,
      "cooker-unload-category": unloadDestinationCategory,
      "cooker-unload-destination": destinationId,
      "cooker-unload-quantity": unloadQuantity,
      "cooker-unload-allocations": allocations,
    };
    Object.entries(values).forEach(([key, value]) =>
      window.sessionStorage.setItem(sk + key, JSON.stringify(value)),
    );
  }, [
    unloadOperationId,
    selectedUnloadCookerId,
    unloadDestinationCategory,
    destinationId,
    unloadQuantity,
    allocations,
  ]);

  const { data: silos = [] } = useQuery({
    queryKey: ["cooker-source-paddy-silos"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, type, quantity, capacity, activity_status, loading_process, loading_variety",
          )
          .in("type", ["paddy_silo", "mill_paddy_silo"])
          .order("name")
      ).data ?? [],
  });
  const { data: cookers = [] } = useQuery({
    queryKey: ["cooker-storage-places", equipment],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, type, quantity, capacity, activity_status, loading_process, loading_variety",
          )
          .eq("type", equipment)
          .order("name")
      ).data ?? [],
    refetchInterval: 3000,
  });
  // Cookers and boilers share their records; each screen keeps only its own equipment's.
  const ownCookerIds = useMemo(
    () => new Set((cookers as any[]).map((item: any) => String(item.id))),
    [cookers],
  );
  const isOwnCooker = (row: any) => ownCookerIds.has(String(row?.cooker_id));
  const { data: batches = [], isFetched: batchesLoaded } = useQuery({
    queryKey: ["cooker-paddy-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_issued_for_production")
          .select(
            "id, batch_id, issued_qty, used_qty, issued_at, process, paddy_batches(id, batch_number, variety, owner_name, owner_type, paddy_intakes(lot_number)), production_runs!paddy_issued_for_production_id(paddy_silo_id, paddy_used_qtl)",
          )
          .order("issued_at", { ascending: false })
      ).data ?? [],
  });
  const { data: plantBatches = [] } = useQuery({
    queryKey: ["cooker-plant-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("plant_batches")
          .select("id, paddy_batch_id, plant_batch_number, process, variety")
          .order("plant_batch_number", { ascending: true })
      ).data ?? [],
  });
  const { data: allCookerHoldingEntries = [] } = useQuery({
    queryKey: ["cooker-holding-entries"],
    queryFn: async () =>
      (
        await supabase
          .from("cooker_holding_entries")
          .select("id, cooker_id, plant_batch_id, quantity, status, entered_at, transferred_at")
          .eq("status", "open")
          .order("entered_at", { ascending: true })
      ).data ?? [],
    refetchInterval: 3000,
  });
  const cookerHoldingEntries = (allCookerHoldingEntries as any[]).filter(isOwnCooker);
  const { data: pendingCookerAnalysisRecords = [] } = useQuery({
    queryKey: ["cooker-pending-analysis"],
    queryFn: async () =>
      (
        await supabase
          .from("cooker_analysis_records")
          .select(
            "id, pending_load_key, stage, broken, rice, discolour_grain, moisture, created_at, analysis_scope",
          )
          .like("pending_load_key", "plant-batch:%")
          .order("created_at", { ascending: true })
      ).data ?? [],
    refetchInterval: 3000,
  });
  const pendingAnalysisByPlantBatchId = new Map<string, any[]>();
  (pendingCookerAnalysisRecords as any[]).forEach((record) => {
    const plantBatchId = String(record.pending_load_key || "").replace("plant-batch:", "");
    if (!plantBatchId) return;
    const records = pendingAnalysisByPlantBatchId.get(plantBatchId) ?? [];
    records.push(record);
    pendingAnalysisByPlantBatchId.set(plantBatchId, records);
  });
  const activeCookerHoldingEntries = cookerHoldingEntries.filter(
    (entry: any) => entry.status === "open" && !entry.transferred_at,
  );
  // Moved into the cooker but not cooked yet: still a transferred batch.
  const transferredCookerHoldingEntries = cookerHoldingEntries.filter(
    (entry: any) => entry.status === "open" && entry.transferred_at,
  );
  const { data: cookerHoldingSources = [] } = useQuery({
    queryKey: ["cooker-holding-sources"],
    queryFn: async () =>
      (
        await supabase
          .from("plant_batch_source_allocations")
          .select("plant_batch_id, source_silo_id, source_batch_type, source_batch_id, quantity")
      ).data ?? [],
    refetchInterval: 3000,
  });
  const { data: driedBatches = [] } = useQuery({
    queryKey: ["cooker-dried-plant-batches"],
    queryFn: async () =>
      (
        await supabase
          .from("dried_plant_batches")
          .select(
            "id, dryer_id, batch_number, total_quantity, unloaded_quantity, remaining_quantity, status, started_at, updated_at",
          )
          .order("started_at", { ascending: false })
      ).data ?? [],
  });
  const { data: dryerUnloadEvents = [], isFetched: movementsLoaded } = useQuery({
    queryKey: ["cooker-dryer-unload-events"],
    queryFn: async () =>
      (
        await supabase
          .from("drying_events")
          .select(
            "id, dryer_id, paddy_silo_id, unload_silo_id, qty, status, created_at, unloaded_at, process, variety, process_done, issued_group_key, plant_batch_id, dried_plant_batch_id, cooked_plant_batch_id, paddy_issued_for_production_id, paddy_issued_for_production!drying_events_paddy_issued_for_production_id_fkey(id, issue_name, batch_id, process, paddy_batches(id, batch_number, variety, owner_name, owner_type, paddy_intakes(lot_number)))",
          )
          .in("status", ["unloaded", "issued_to_production"])
          .order("created_at", { ascending: false })
      ).data ?? [],
    refetchInterval: 5000,
  });
  const { data: allOperations = [] } = useQuery({
    queryKey: ["cooker-operations"],
    queryFn: async () =>
      (
        await supabase
          .from("cooker_operations")
          .select(
            "id, cooker_id, source_paddy_silo_id, paddy_batch_id, plant_batch_id, dried_plant_batch_id, paddy_issued_for_production_id, source_variety, source_process, quantity, process, process_done, transfer_completed_at, status, issued_at, cooking_started_at, cooking_completed_at, unload_started_at, unload_completed_at, paddy_batches(id, batch_number, variety, owner_name, owner_type, paddy_intakes(lot_number)), plant_batches(id, plant_batch_number, paddy_batch_id), dried_plant_batches(id, batch_number, total_quantity, unloaded_quantity, remaining_quantity, status), cooker_operation_sources(id, source_paddy_silo_id, paddy_batch_id, plant_batch_id, dried_plant_batch_id, paddy_issued_for_production_id, quantity, paddy_batches(id, batch_number, variety, owner_name, owner_type, paddy_intakes(lot_number)), plant_batches(id, plant_batch_number, paddy_batch_id), dried_plant_batches(id, batch_number, total_quantity, unloaded_quantity, remaining_quantity, status)), cooker_analysis_records(id, cooker_operation_id, cooker_plant_batch_id, cooked_plant_batch_id, stage, broken, rice, discolour_grain, moisture, remaining, analysis_scope, created_at), cooker_plant_batches(id, batch_number, total_quantity, remaining_quantity, status, process, process_done, variety, cooker_analysis_records(id, cooker_operation_id, cooker_plant_batch_id, cooked_plant_batch_id, stage, broken, rice, discolour_grain, moisture, remaining, analysis_scope, created_at)), cooker_runs(id, run_number, process_done, started_at, ended_at, target_duration_seconds), cooked_plant_batches(id, cooker_operation_id, paddy_batch_id, dried_plant_batch_id, batch_number, total_quantity, unloaded_quantity, remaining_quantity, status, process, process_done, variety, cooker_analysis_records(id, cooker_operation_id, cooker_plant_batch_id, cooked_plant_batch_id, stage, broken, rice, discolour_grain, moisture, remaining, analysis_scope, created_at), cooked_plant_batch_sources(id, source_paddy_silo_id, paddy_batch_id, plant_batch_id, dried_plant_batch_id, quantity)), cooker_operation_destinations(id, destination_silo_id, quantity)",
          )
          .order("issued_at", { ascending: false })
      ).data ?? [],
    refetchInterval: 3000,
  });
  const operations = useMemo(
    () => (allOperations as any[]).filter((row: any) => ownCookerIds.has(String(row?.cooker_id))),
    [allOperations, ownCookerIds],
  );
  const driedBatchIds = Array.from(
    new Set(
      (operations as any[]).flatMap((operation) =>
        (operation.cooker_operation_sources ?? [])
          .map((source: any) => source.dried_plant_batch_id)
          .filter(Boolean),
      ),
    ),
  );
  const { data: dryerAnalysisRecords = [] } = useQuery({
    queryKey: ["cooker-source-dryer-analysis", driedBatchIds],
    enabled: driedBatchIds.length > 0,
    queryFn: async () =>
      (
        await supabase
          .from("analysis_records")
          .select("*")
          .in("dried_plant_batch_id", driedBatchIds)
          .order("created_at", { ascending: true })
      ).data ?? [],
  });
  const dryerAnalysisByBatchId = new Map<string, any[]>();
  (dryerAnalysisRecords as any[]).forEach((record) => {
    const records = dryerAnalysisByBatchId.get(String(record.dried_plant_batch_id)) ?? [];
    records.push(record);
    dryerAnalysisByBatchId.set(String(record.dried_plant_batch_id), records);
  });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const { data: dryerRuns = [] } = useQuery({
    queryKey: ["cooker-source-dryer-runs"],
    queryFn: async () =>
      (await supabase.from("dryer_runs").select("id, dried_plant_batch_id, started_at, ended_at"))
        .data ?? [],
  });
  const { data: destinations = [] } = useQuery({
    queryKey: ["cooker-unload-destinations"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, type, quantity, capacity, activity_status, loading_process, loading_variety",
          )
          .in("type", [
            "paddy_silo",
            "mill_paddy_silo",
            "godown_silos",
            "cooker",
            "rice_silo",
            "final_rice_silo",
          ])
          .order("name")
      ).data ?? [],
  });
  const { data: allUnloadHistory = [] } = useQuery({
    queryKey: ["cooker-unload-history"],
    queryFn: async () =>
      (
        await supabase
          .from("cooker_unload_batches")
          .select(
            "id, cooked_plant_batch_id, cooker_operation_id, cooker_id, status, unload_quantity, started_at, completed_at, cooked_plant_batches(id, batch_number, total_quantity, unloaded_quantity, remaining_quantity, process, variety), cooker_unload_destinations(id, target_silo_id, quantity)",
          )
          .order("created_at", { ascending: false })
      ).data ?? [],
  });

  const unloadHistory = (allUnloadHistory as any[]).filter(isOwnCooker);

  const eligibleBatchesForSilo = (siloId: string) =>
    batches.filter((item: any) => {
      const siloRuns = (item.production_runs ?? []).filter(
        (run: any) => String(run.paddy_silo_id) === siloId,
      );
      const used =
        Number(item.used_qty || 0) +
        siloRuns.reduce((sum: number, run: any) => sum + Number(run.paddy_used_qtl || 0), 0);
      return siloRuns.length > 0 && Number(item.issued_qty || 0) > used;
    });
  const eligibleDriedBatchesForSilo = (siloId: string) =>
    dryerUnloadEvents.flatMap((event: any) => {
      if (String(event.unload_silo_id) !== String(siloId) || Number(event.qty || 0) <= 0) return [];
      const eventTime = new Date(event.unloaded_at || event.created_at || 0).getTime();
      const batch = driedBatches
        .filter((item: any) => String(item.dryer_id) === String(event.dryer_id))
        .filter((item: any) => new Date(item.started_at || 0).getTime() <= eventTime)
        .filter((item: any) => new Date(item.updated_at || 0).getTime() >= eventTime)
        .sort(
          (a: any, b: any) =>
            new Date(b.started_at || 0).getTime() - new Date(a.started_at || 0).getTime(),
        )[0];
      if (!batch) return [];
      return [
        {
          id: event.id,
          batch_id: null,
          dried_plant_batch_id: batch.id,
          dried_plant_batches: batch,
          paddy_batches: null,
          paddy_issued_for_production_id: null,
          issued_qty: Number(event.qty || 0),
          used_qty: 0,
          process: event.process || "",
          source_variety: event.variety || "",
          issued_at: event.unloaded_at || event.created_at,
        },
      ];
    });

  const eligibleDirectPlantBatchesForSilo = (siloId: string) =>
    dryerUnloadEvents.flatMap((event: any) => {
      if (
        event.status !== "issued_to_production" ||
        String(event.unload_silo_id) !== String(siloId) ||
        Number(event.qty || 0) <= 0
      )
        return [];

      const issue = firstRelation(event.paddy_issued_for_production);
      const batch = paddyIssueBatch(issue);
      if (!issue?.id || !issue.batch_id || !batch) return [];

      return [
        {
          id: event.id,
          batch_id: issue.batch_id,
          plant_batch_id: event.plant_batch_id || null,
          paddy_batches: batch,
          paddy_issued_for_production_id: issue.id,
          issued_qty: Number(event.qty || 0),
          used_qty: 0,
          process: event.process || issue.process || batch.process || "",
          source_variety: event.variety || batch.variety || "",
          issue_name: issue.issue_name,
          issued_at: event.created_at,
        },
      ];
    });

  // What is in a silo right now, oldest first, each with the batch it belongs to.
  // Built from the movement record, so batches that already left the silo are not offered again.
  const sourceBatchesForSilo = (siloId: string) =>
    [...buildPaddyEntries(siloId, batches, dryerUnloadEvents)]
      .sort(
        (a: any, b: any) => new Date(a.loadedAt || 0).getTime() - new Date(b.loadedAt || 0).getTime(),
      )
      .map((entry: any) => {
        const sourceType = entry.sourceType || "paddy_batch";
        const sourceId = entry.sourceBatchId || entry.batchId || null;
        return {
          ...entry.sourceItem,
          id: entry.id,
          sourceItem: entry.sourceItem || null,
          source_type: sourceType,
          source_batch_id: sourceType === "cooked_plant_batch" ? sourceId : null,
          cooked_plant_batch_id: sourceType === "cooked_plant_batch" ? sourceId : null,
          dried_plant_batch_id: sourceType === "dried_plant_batch" ? sourceId : null,
          plant_batch_id: sourceType === "plant_batch" ? sourceId : null,
          batch_id: sourceType === "paddy_batch" ? sourceId : null,
          paddy_issued_for_production_id:
            sourceType === "paddy_batch" && entry.sourceItem?.batch_id && entry.sourceItem?.id
              ? entry.sourceItem.id
              : null,
          paddy_batches: entry.sourceItem?.paddy_batches || null,
          issue_name: entry.sourceLabel,
          issued_qty: entry.quantity,
          used_qty: 0,
          process: entry.processStage,
          source_variety: entry.variety,
          process_done: entry.processDone || null,
          issued_at: entry.loadedAt,
        };
      });
  const issueSourceTotal = sourceSiloIds.reduce(
    (sum, id) => sum + Number(sourceSiloQuantities[id] || 0),
    0,
  );
  const issueDestinationTotal = Number(cookerQuantity || 0);
  const selectedCooker = cookers.find((item: any) => String(item.id) === cookerId);
  // Until the operator types a quantity, the selected machine follows the silo total.
  const [cookerQtyTouched, setCookerQtyTouched] = useState(false);
  const issueMatchQuantity = matchSourceQuantity({
    sourceTotal: issueSourceTotal,
    room:
      selectedCooker?.capacity == null
        ? null
        : Number(selectedCooker.capacity || 0) - Number(selectedCooker.quantity || 0),
  });
  useEffect(() => {
    if (!selectedCooker || cookerQtyTouched || issueSourceTotal <= 0) return;
    if (Math.abs(Number(cookerQuantity || 0) - issueMatchQuantity) < 0.0001) return;
    setCookerQuantity(String(issueMatchQuantity));
  }, [selectedCooker, cookerQtyTouched, issueSourceTotal, issueMatchQuantity, cookerQuantity]);
  const selectedSourceSilos = useMemo(
    () =>
      sourceSiloIds
        .map((siloId) => silos.find((item: any) => String(item.id) === siloId))
        .filter(Boolean),
    [silos, sourceSiloIds],
  );
  const selectedSourceBatches = useMemo(
    () =>
      sourceSiloIds.flatMap((siloId) =>
        sourceBatchesForSilo(siloId).map((item: any) => ({ ...item, sourceSiloId: siloId })),
      ),
    [batches, driedBatches, dryerUnloadEvents, sourceSiloIds],
  );
  const selectedCurrentSourceBatches = useMemo(() => {
    const latestBySilo = new Map<string, any>();

    selectedSourceBatches.forEach((item: any) => {
      const siloId = String(item.sourceSiloId);
      const existing = latestBySilo.get(siloId);
      if (
        !existing ||
        new Date(item.issued_at || 0).getTime() > new Date(existing.issued_at || 0).getTime()
      ) {
        latestBySilo.set(siloId, item);
      }
    });

    return sourceSiloIds.map((siloId) => latestBySilo.get(siloId)).filter(Boolean);
  }, [selectedSourceBatches, sourceSiloIds]);
  // Stock with no batch record can still be issued; it moves as plain silo stock.
  const hasSourceIdentity = selectedSourceBatches.every((item: any) =>
    Boolean(sourceBatchId(item)),
  );
  const cookerAvailable =
    selectedCooker?.capacity == null
      ? null
      : Math.max(0, Number(selectedCooker.capacity) - Number(selectedCooker.quantity || 0));
  const issueHasMatch =
    issueSourceTotal > 0 &&
    issueDestinationTotal > 0 &&
    issueSourceTotal === issueDestinationTotal &&
    (cookerAvailable == null || issueDestinationTotal <= cookerAvailable);
  const unloadableOperations = operations.filter((operation: any) => {
    const cookedBatch =
      firstRelation(operation.cooked_plant_batches) ||
      firstRelation(operation.cooker_plant_batches);
    const cooker = cookers.find((item: any) => String(item.id) === String(operation.cooker_id));
    return (
      (!selectedUnloadCookerId || String(operation.cooker_id) === selectedUnloadCookerId) &&
      ["issued", "cooking", "completed", "unloading"].includes(operation.status) &&
      (Number(cookedBatch?.remaining_quantity || 0) > 0 || Number(cooker?.quantity || 0) > 0)
    );
  });
  const unloadOperation = operations.find(
    (operation: any) => String(operation.id) === unloadOperationId,
  );
  const selectedUnloadCooker = cookers.find(
    (cooker: any) => String(cooker.id) === selectedUnloadCookerId,
  );
  const unloadBatch =
    firstRelation(unloadOperation?.cooked_plant_batches) ||
    firstRelation(unloadOperation?.cooker_plant_batches) ||
    (unloadOperation
      ? {
          batch_number: "—",
          total_quantity: unloadOperation.quantity,
          remaining_quantity: unloadOperation.quantity,
          process: unloadOperation.process,
          variety: unloadOperation.source_variety,
        }
      : null);
  const unloadCookedBatch = firstRelation(unloadOperation?.cooked_plant_batches);
  const unloadCookerPlantBatch = firstRelation(unloadOperation?.cooker_plant_batches);
  const unloadBatchType = w("COOKING BATCH");
  const unloadMetadata = {
    ...operationMetadata(unloadOperation),
    process: operationMetadata(unloadOperation).process || unloadBatch?.process || "",
    variety: operationMetadata(unloadOperation).variety || unloadBatch?.variety || "",
  };
  const unloadProcessDone =
    unloadBatch?.process_done ||
    unloadOperation?.process_done ||
    unloadOperation?.cooker_runs?.find((run: any) => run.process_done)?.process_done ||
    "";
  const unloadSourceRows = cookerSourceRows(unloadOperation, silos, plantBatches);
  const unloadRunHistory = [...(unloadOperation?.cooker_runs ?? [])].sort(
    (a: any, b: any) =>
      new Date(a.started_at || 0).getTime() - new Date(b.started_at || 0).getTime(),
  );
  const unloadAnalysisRecords = [...(unloadBatch?.cooker_analysis_records ?? [])].sort(
    (a: any, b: any) =>
      new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime(),
  );
  const unloadSourceTotal = Math.max(
    Number(unloadBatch?.remaining_quantity || 0),
    Number(selectedUnloadCooker?.quantity || 0),
  );
  const unloadDestinationTotal =
    allocations.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0) +
    (allocations.length === 0 ? Number(unloadQuantity || 0) : 0);
  const unloadHasMatch =
    unloadDestinationTotal > 0 && Math.abs(unloadDestinationTotal - unloadSourceTotal) < 0.0001;
  const unloadDestinationIds = allocations.map((allocation) => allocation.destination_silo_id);
  const { activities: unloadDestinationActivities } =
    useStorageRecentActivity(unloadDestinationIds);
  const unloadDestinationProcesses = Array.from(
    new Set(
      allocations
        .map((allocation) => {
          const destination = destinations.find(
            (item: any) => String(item.id) === String(allocation.destination_silo_id),
          );
          return sentenceCaseProcess(
            String(
              destination?.loading_process ||
                unloadDestinationActivities[allocation.destination_silo_id]?.metadata?.process ||
                "",
            ),
          );
        })
        .filter(Boolean),
    ),
  ).join(", ");
  const unloadDestinationVarieties = Array.from(
    new Set(
      allocations
        .map((allocation) => {
          const destination = destinations.find(
            (item: any) => String(item.id) === String(allocation.destination_silo_id),
          );
          return String(
            destination?.loading_variety ||
              unloadDestinationActivities[allocation.destination_silo_id]?.metadata?.variety ||
              "",
          );
        })
        .filter(Boolean),
    ),
  ).join(", ");
  const unloadMetadataMatches = (() => {
    const sourceProcess = String(unloadMetadata.process || "")
      .trim()
      .toLowerCase();
    const sourceVariety = String(unloadMetadata.variety || "")
      .trim()
      .toLowerCase();
    const destinationProcesses = allocations
      .map(
        (allocation) =>
          destinations.find((item: any) => String(item.id) === allocation.destination_silo_id)
            ?.loading_process,
      )
      .filter(Boolean)
      .map((value: string) => value.trim().toLowerCase());
    const destinationVarieties = allocations
      .map(
        (allocation) =>
          destinations.find((item: any) => String(item.id) === allocation.destination_silo_id)
            ?.loading_variety,
      )
      .filter(Boolean)
      .map((value: string) => value.trim().toLowerCase());
    return (
      (destinationProcesses.length === 0 ||
        !sourceProcess ||
        destinationProcesses.every((value) => value === sourceProcess)) &&
      (destinationVarieties.length === 0 ||
        !sourceVariety ||
        destinationVarieties.every((value) => value === sourceVariety))
    );
  })();
  const [unloadMetadataConfirmed, setUnloadMetadataConfirmed] = useState(false);

  useEffect(() => {
    setUnloadMetadataConfirmed(false);
  }, [unloadHasMatch, unloadMetadataMatches]);
  const pendingUnloadBatches = unloadHistory.filter(
    (entry: any) => entry.status === "transfer_pending",
  );
  const transferredUnloadBatches = unloadHistory.filter(
    (entry: any) => entry.status === "completed",
  );

  const refresh = () => {
    for (const key of [
      "cooker-operations",
      "cooker-plant-batches",
      "plant-batches",
      "cooker-storage-places",
      "cooker-source-paddy-silos",
      "cooker-unload-destinations",
      "cooker-unload-history",
      "storage-cookers",
      "storage-dryers",
      "storage-places",
      "storage-paddy-silos",
      "storage-paddy-silos-issue",
      "storage-places-mill",
      "silos-storage-places",
      "intake-silos-issued",
      "intake-silos-drying-events",
      "paddy-silo-unload-events",
      "paddy-silo-loading",
      "silos-issued",
      "silos-production-runs",
      "silos-drying-events",
    ])
      queryClient.invalidateQueries({ queryKey: [key], refetchType: "all" });
    queryClient.invalidateQueries({ queryKey: ["storage-recent-activity"] });
  };

  const validateSourceQuantities = () => {
    if (
      sourceSiloIds.length === 0 ||
      sourceSiloIds.some((id) => Number(sourceSiloQuantities[id] || 0) <= 0)
    ) {
      throw new Error("Enter a positive quantity for every selected paddy silo");
    }
    for (const sourceSiloId of sourceSiloIds) {
      const silo = silos.find((item: any) => String(item.id) === sourceSiloId);
      if (Number(sourceSiloQuantities[sourceSiloId]) > Number(silo?.quantity || 0)) {
        throw new Error(
          `Quantity exceeds the available amount in ${silo?.name || "the selected paddy silo"}`,
        );
      }
    }
  };

  const issue = async () => {
    setIsIssuing(true);
    try {
      // The batch each quantity belongs to comes from the movement record; issuing before it
      // has loaded would cut the batch off from its earlier drying and cooking history.
      if (!batchesLoaded || !movementsLoaded)
        throw new Error("Silo contents are still loading. Please try again in a moment.");
      validateSourceQuantities();
      const totalQuantity = sourceSiloIds.reduce(
        (sum, id) => sum + Number(sourceSiloQuantities[id] || 0),
        0,
      );
      const selectedCooker = cookers.find((cooker: any) => String(cooker.id) === cookerId);
      const currentOperation = operations.find(
        (operation: any) =>
          String(operation.cooker_id) === String(cookerId) &&
          ["issued", "cooking", "completed", "unloading"].includes(operation.status) &&
          !operation.transfer_completed_at,
      );
      const sourceMetadata = selectedCurrentSourceBatches[0];
      const sourceVariety = String(
        sourceBatchRecord(sourceMetadata)?.variety || sourceMetadata?.source_variety || "",
      )
        .trim()
        .toLowerCase();
      const sourceProcess = String(sourceMetadata?.process || sourceMetadata?.source_process || "")
        .trim()
        .toLowerCase();
      const cookerVariety = String(
        currentOperation?.source_variety || operationMetadata(currentOperation).variety || "",
      )
        .trim()
        .toLowerCase();
      const cookerProcess = String(
        currentOperation?.source_process || operationMetadata(currentOperation).process || "",
      )
        .trim()
        .toLowerCase();
      if (
        Number(selectedCooker?.quantity || 0) > 0 &&
        ((cookerVariety && sourceVariety && cookerVariety !== sourceVariety) ||
          (cookerProcess && sourceProcess && cookerProcess !== sourceProcess))
      ) {
        throw new Error(w("The selected Cooker already contains a different variety or process"));
      }
      if (
        selectedCooker?.capacity != null &&
        Number(selectedCooker.quantity || 0) + issueDestinationTotal >
          Number(selectedCooker.capacity)
      ) {
        throw new Error(w("Cooker does not have enough remaining capacity"));
      }
      const allocations = sourceSiloIds.flatMap((sourceSiloId) => {
        let remaining = Number(sourceSiloQuantities[sourceSiloId] || 0);
        const rows: any[] = [];
        sourceBatchesForSilo(sourceSiloId).forEach((sourceBatch: any) => {
          if (remaining <= 0.0001) return;
          const quantity = Number(
            Math.min(remaining, Number(sourceBatch.issued_qty || 0)).toFixed(3),
          );
          if (quantity <= 0) return;
          const cookedPlantBatchId = sourceBatch.cooked_plant_batch_id || null;
          const driedPlantBatchId = !cookedPlantBatchId ? sourceBatch.dried_plant_batch_id || null : null;
          const plantBatchId =
            !cookedPlantBatchId && !driedPlantBatchId ? sourceBatch.plant_batch_id || null : null;
          const paddyBatchId =
            !cookedPlantBatchId && !driedPlantBatchId && !plantBatchId
              ? sourceBatch.batch_id || null
              : null;
          remaining -= quantity;
          rows.push({
            source_paddy_silo_id: sourceSiloId,
            paddy_batch_id: paddyBatchId,
            plant_batch_id: plantBatchId,
            dried_plant_batch_id: driedPlantBatchId,
            ...(cookedPlantBatchId
              ? { source_batch_id: cookedPlantBatchId, source_type: "cooked_plant_batch" }
              : {}),
            paddy_issued_for_production_id: paddyBatchId
              ? sourceBatch.paddy_issued_for_production_id || null
              : null,
            quantity,
          });
        });
        if (remaining > 0.0001) {
          // Stock in the silo beyond what the batch records cover still moves with the last batch.
          if (rows.length > 0) {
            rows[rows.length - 1].quantity = Number(
              (rows[rows.length - 1].quantity + remaining).toFixed(3),
            );
          } else {
            rows.push({ source_paddy_silo_id: sourceSiloId, quantity: Number(remaining.toFixed(3)) });
          }
        }
        return rows;
      });
      const { data, error } = await supabase.rpc("issue_to_cooker", {
        p_cooker_id: cookerId,
        p_allocations: allocations,
        p_process: equipmentProcessDone(equipment),
      });
      if (error) throw error;
      toast.success(w("Issued to Cooker"));
      setConfirmOpen(false);
      setBatchId("");
      setCookerQuantity("");
      setSourceSiloIds([]);
      setSourceSiloQuantities({});
      window.sessionStorage.removeItem(sk + "issue-cooker-source-silos");
      window.sessionStorage.removeItem(sk + "issue-cooker-source-quantities");
      window.sessionStorage.removeItem(sk + "issue-cooker-cooker");
      window.sessionStorage.removeItem(sk + "issue-cooker-quantity");
      refresh();
      setIssueSubTab("active-batches");
      return data;
    } catch (error: any) {
      toast.error(error?.message || w("Failed to issue to Cooker"));
    } finally {
      setIsIssuing(false);
    }
  };

  const completeIssue = async (operationId: string) => {
    setIsCompletingIssue(true);
    try {
      const { error } = await supabase.rpc("complete_cooker_issue", {
        p_cooker_operation_id: operationId,
      });
      if (error) throw error;
      toast.success(w("Cooker transfer completed"));
      refresh();
    } catch (error: any) {
      toast.error(error?.message || w("Failed to complete Cooker transfer"));
    } finally {
      setIsCompletingIssue(false);
    }
  };

  const completeCleanCookerTransfer = async (holdingEntryId: string) => {
    setIsCompletingIssue(true);
    try {
      const { error } = await supabase.rpc("complete_clean_cooker_transfer", {
        p_holding_entry_id: holdingEntryId,
      });
      if (error) throw error;
      toast.success(w("Cooker transfer completed"));
      refresh();
    } catch (error: any) {
      toast.error(error?.message || w("Failed to complete Cooker transfer"));
    } finally {
      setIsCompletingIssue(false);
    }
  };

  const startCooking = async (operationId: string) => {
    setIsStartingCooking(true);
    try {
      const { error } = await supabase.rpc("start_cooking", {
        p_cooker_operation_id: operationId,
      });
      if (error) throw error;
      toast.success(w("Cooking started"));
      refresh();
    } catch (error: any) {
      toast.error(error?.message || w("Failed to start cooking"));
    } finally {
      setIsStartingCooking(false);
    }
  };

  const saveAnalysis = async (payload: {
    plantBatchId?: string;
    cookerPlantBatchId?: string;
    cookedPlantBatchId?: string;
    cookerOperationId?: string | null;
    stage: "before" | "during" | "after";
    broken: number | null;
    rice: number | null;
    discolourGrain: number | null;
    moisture: number | null;
    remaining?: number | null;
  }) => {
    setIsSavingAnalysis(true);
    try {
      const { error } = await supabase.from("cooker_analysis_records").insert({
        cooker_plant_batch_id: payload.plantBatchId ? null : (payload.cookerPlantBatchId ?? null),
        cooked_plant_batch_id: payload.plantBatchId ? null : (payload.cookedPlantBatchId ?? null),
        cooker_operation_id: payload.plantBatchId ? null : (payload.cookerOperationId ?? null),
        pending_load_key: payload.plantBatchId ? `plant-batch:${payload.plantBatchId}` : null,
        stage: payload.plantBatchId ? "before" : payload.stage,
        broken: payload.broken,
        rice: payload.rice,
        discolour_grain: payload.discolourGrain,
        moisture: payload.moisture,
        remaining: payload.remaining,
        analysis_scope:
          payload.cookerOperationId && !payload.plantBatchId ? "combined" : "individual",
      });
      if (error) throw error;
      toast.success(w("Cooker analysis saved"));
      setAnalysisBatch(null);
      refresh();
    } catch (error: any) {
      toast.error(error?.message || w("Failed to save Cooker analysis"));
    } finally {
      setIsSavingAnalysis(false);
    }
  };

  const startUnload = async () => {
    if (!unloadOperation) return;
    setIsStartingUnload(true);
    const nextAllocations = allocations.filter(
      (allocation) => allocation.destination_silo_id && Number(allocation.quantity) > 0,
    );
    if (nextAllocations.length === 0 && destinationId && Number(unloadQuantity) > 0) {
      nextAllocations.push({ destination_silo_id: destinationId, quantity: unloadQuantity });
    }
    try {
      const { error } = await supabase.rpc("start_unload_cooker", {
        p_cooker_operation_id: unloadOperation.id,
        p_allocations: nextAllocations.map((allocation) => ({
          ...allocation,
          quantity: Number(allocation.quantity),
        })),
      });
      if (error) throw error;
      toast.success(w("Cooker unload started"));
      refresh();
      setUnloadOperationId("");
      setSelectedUnloadCookerId("");
      setDestinationId("");
      setUnloadQuantity("");
      setAllocations([]);
      setUnloadSubTab("active-unload");
    } catch (error: any) {
      toast.error(error?.message || w("Failed to start Cooker unload"));
    } finally {
      setIsStartingUnload(false);
    }
  };
  const completeUnload = async (operationId = unloadOperation?.id) => {
    if (!operationId) return;
    setIsCompletingUnload(true);
    try {
      const persistedUnload = unloadHistory.find(
        (entry: any) => String(entry.cooker_operation_id) === String(operationId),
      );
      const persistedDestinationIds = (persistedUnload?.cooker_unload_destinations ?? [])
        .map((destination: any) => destination.target_silo_id)
        .filter(Boolean);
      const { error } = await supabase.rpc("complete_unload_cooker", {
        p_cooker_operation_id: operationId,
      });
      if (error) throw error;

      const destinationIds = Array.from(
        new Set(
          (persistedDestinationIds.length > 0
            ? persistedDestinationIds.map((destination_silo_id: string) => ({
                destination_silo_id,
                quantity: "",
              }))
            : allocations.length > 0
              ? allocations
              : [{ destination_silo_id: destinationId, quantity: unloadQuantity }]
          )
            .map((allocation: any) => allocation.destination_silo_id)
            .filter(Boolean),
        ),
      );

      if (destinationIds.length > 0) {
        const processValue = String(unloadMetadata.process || unloadBatch?.process || "").trim();
        const varietyValue = String(unloadMetadata.variety || unloadBatch?.variety || "").trim();

        const { error: destinationUpdateError } = await supabase
          .from("storage_places")
          .update({
            activity_status: "holding",
            loading_process: processValue || null,
            loading_variety: varietyValue || null,
          })
          .in("id", destinationIds);

        if (destinationUpdateError) throw destinationUpdateError;
      }

      toast.success(w("Cooker unload completed"));
      refresh();
      setUnloadOperationId("");
      setAllocations([]);
    } catch (error: any) {
      toast.error(error?.message || w("Failed to complete Cooker unload"));
    } finally {
      setIsCompletingUnload(false);
    }
  };

  const cookersWithCurrentBatches = cookers
    .filter(
      (cooker: any) =>
        operations.some(
          (operation: any) =>
            String(operation.cooker_id) === String(cooker.id) &&
            ["issued", "cooking", "completed", "unloading"].includes(operation.status),
        ) ||
        cookerHoldingEntries.some(
          (entry: any) =>
            String(entry.cooker_id) === String(cooker.id) &&
            entry.status === "open" &&
            Boolean(entry.transferred_at),
        ),
    )
    .map((cooker: any) => ({
      ...cooker,
      operationId: operations.find(
        (operation: any) =>
          String(operation.cooker_id) === String(cooker.id) &&
          ["issued", "cooking", "completed", "unloading"].includes(operation.status),
      )?.id,
    }));

  // Unload batch card: the same layout as the Issue batch cards (blue while
  // waiting for Transfer Complete, green once transferred).
  const renderUnloadBatchCard = (entry: any, transferred: boolean) => {
    const entryOperation = operations.find(
      (operation: any) => String(operation.id) === String(entry.cooker_operation_id),
    );
    const entryBatch =
      firstRelation(entryOperation?.cooked_plant_batches) ||
      firstRelation(entry.cooked_plant_batches);
    const entryCooker = cookers.find(
      (cooker: any) => String(cooker.id) === String(entry.cooker_id),
    );
    const tone = transferred ? "green" : "blue";
    const border = transferred ? "border-green-200" : "border-blue-200";
    const runs = entryOperation?.cooker_runs ?? [];
    const analysisRecords = [...(entryBatch?.cooker_analysis_records ?? [])]
      .filter((record: any) => record.analysis_scope !== "combined")
      .sort(
        (a: any, b: any) =>
          new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime(),
      );
    const unloadDestinations = (entry.cooker_unload_destinations ?? []).map((destination: any) => ({
      ...destination,
      place: destinations.find(
        (item: any) => String(item.id) === String(destination.target_silo_id),
      ),
    }));
    const destinationTotal = unloadDestinations.reduce(
      (sum: number, destination: any) => sum + Number(destination.quantity || 0),
      0,
    );
    const batchProcess = sentenceCaseProcess(entryBatch?.process) || "—";
    const batchVariety = entryBatch?.variety || "—";
    const when = (value: any) => (value ? new Date(value).toLocaleString(getIntlLocale()) : "—");
    return (
      <Card
        key={entry.id}
        data-testid={transferred ? "transferred-unload-batch" : "active-unload-batch"}
        className={`${border} ${transferred ? "bg-green-50" : "bg-blue-50"} p-4`}
      >
        <div className="space-y-3">
          <div className={`flex items-start justify-between border-b ${border} pb-3`}>
            <div>
              <div className="text-lg font-semibold">
                {w("COOKING BATCH")} {entryBatch?.batch_number ?? "—"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {entryCooker?.name || w("Cooker")} ·{" "}
                {transferred ? "Transfer Completed" : "Waiting for Transfer Complete"}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Transfer Started: {when(entry.started_at)}
              </div>
              {transferred && (
                <div className="mt-1 text-xs font-semibold text-green-700">
                  Transfer Completed: {when(entry.completed_at)}
                </div>
              )}
            </div>
            <Badge variant="secondary">
              {qtl(entry.unload_quantity)} → {qtl(destinationTotal || entry.unload_quantity)} ✓
            </Badge>
          </div>
          <div
            className={`grid gap-3 rounded-md border ${border} ${
              tone === "green" ? "bg-green-100/70" : "bg-blue-100/70"
            } p-3 text-sm sm:grid-cols-2`}
          >
            <div>
              <div className="font-semibold text-slate-700">SOURCE</div>
              <div>Process: {batchProcess}</div>
              <div>Variety: {batchVariety}</div>
            </div>
            <div>
              <div className="font-semibold text-slate-700">DESTINATION</div>
              <div>Process: {transferred ? batchProcess : "—"}</div>
              <div>Variety: {transferred ? batchVariety : "—"}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="mb-2 text-xs text-muted-foreground">{w("From Cookers")}</div>
              <Badge variant="outline" className="mb-1">
                {w("Cooker")}
              </Badge>
              <div className="font-medium">{entryCooker?.name || w("Cooker")}</div>
              <div className="font-medium">
                {w("COOKING BATCH")} {entryBatch?.batch_number ?? "—"}
              </div>
              <div className="text-muted-foreground">{qtl(entry.unload_quantity)}</div>
            </div>
            <div>
              <div className="mb-2 text-xs text-muted-foreground">To Silos</div>
              {unloadDestinations.length === 0 ? (
                <div className="text-muted-foreground">—</div>
              ) : (
                unloadDestinations.map((destination: any) => (
                  <div key={destination.id} className="mb-2 last:mb-0">
                    <Badge variant="outline" className="mb-1">
                      {placeTypeLabel(destination.place?.type)}
                    </Badge>
                    <div className="font-medium">{destination.place?.name || "Destination"}</div>
                    <div className="text-muted-foreground">{qtl(destination.quantity)}</div>
                  </div>
                ))
              )}
            </div>
          </div>
          <BatchHistory batchId={entry.cooker_operation_id} />
          <div className={`rounded border ${border} bg-white/80 p-3 text-xs`}>
            <div className="mb-2 text-sm font-semibold">{w("COOKING HISTORY")}</div>
            {runs.length === 0 ? (
              <div className="mb-3 text-xs text-muted-foreground">
                {w("No cooker run history recorded yet.")}
              </div>
            ) : (
              <div className="mb-2 space-y-1 text-xs text-muted-foreground">
                {runs.map((run: any, index: number) => (
                  <div key={run.id || index}>
                    {w("Cook")} {index + 1}: {when(run.started_at)}
                    {run.ended_at ? ` → ${when(run.ended_at)}` : ""}
                  </div>
                ))}
              </div>
            )}
            <div className="font-semibold">ANALYSIS</div>
            {analysisRecords.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className={`border-b ${border}`}>
                      <th className="py-1 text-left">Stage</th>
                      <th className="py-1 text-center">Broken (%)</th>
                      <th className="py-1 text-center">Rice (%)</th>
                      <th className="py-1 text-center">Discolour Grain (%)</th>
                      <th className="py-1 text-center">Moisture (%)</th>
                      <th className="py-1 text-right">Recorded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysisRecords.map((record: any) => (
                      <tr key={record.id} className="border-b border-slate-100">
                        <td className="py-1">
                          {record.stage === "before"
                            ? w("Before Cooking")
                            : record.stage === "during"
                              ? w("During Cooking")
                              : w("After Cooking")}
                        </td>
                        <td className="py-1 text-center">
                          {record.broken != null ? `${record.broken}%` : "—"}
                        </td>
                        <td className="py-1 text-center">
                          {record.rice != null ? `${record.rice}%` : "—"}
                        </td>
                        <td className="py-1 text-center">
                          {record.discolour_grain != null ? `${record.discolour_grain}%` : "—"}
                        </td>
                        <td className="py-1 text-center">
                          {record.moisture != null ? `${record.moisture}%` : "—"}
                        </td>
                        <td className="py-1 text-right text-muted-foreground">
                          {when(record.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div>No analysis recorded</div>
            )}
            {!transferred && (
              <Button
                type="button"
                variant="outline"
                className="mt-3 w-full"
                data-testid="open-active-cooker-analysis"
                onClick={() =>
                  setAnalysisBatch({
                    id: entryBatch?.id,
                    batchNumber: entryBatch?.batch_number,
                    batchType: "cooked",
                    beforeOnly: false,
                  })
                }
                disabled={!entryBatch?.id || isSavingAnalysis}
              >
                + ADD ANALYSIS
              </Button>
            )}
          </div>
          {!transferred && (
            <Button
              type="button"
              className="mt-3 w-full bg-green-600 hover:bg-green-700 thumb-bar"
              disabled={isCompletingUnload}
              onClick={() => {
                setUnloadOperationId(String(entry.cooker_operation_id));
                void completeUnload(String(entry.cooker_operation_id));
              }}
            >
              {isCompletingUnload ? "Completing…" : "TRANSFER COMPLETE"}
            </Button>
          )}
        </div>
      </Card>
    );
  };

  return (
    <CookerEquipmentContext.Provider value={equipment}>
    <TabsShell>
      {tab === "issue-to-cooker" ? (
        <Tabs value={issueSubTab} onValueChange={setIssueSubTab} className="space-y-4">
          <TabsList className="w-full justify-start">
            <TabsTrigger value="select-cooker">{w("Select Cooker")}</TabsTrigger>
            <TabsTrigger value="active-batches">Active Batches</TabsTrigger>
            <TabsTrigger value="transferred-batches">Transferred Batches</TabsTrigger>
          </TabsList>
          <TabsContent value="select-cooker" className="space-y-4">
            <Card className="p-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <Label>Paddy Silos</Label>
                  <div className="mt-2 grid gap-2 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                    {silos.map((silo: any) => {
                      const siloId = String(silo.id);
                      const selected = sourceSiloIds.includes(siloId);
                      const eligibleBatches = sourceBatchesForSilo(siloId);
                      const sourceInventory = buildPaddyEntries(siloId, batches, dryerUnloadEvents);
                      const sourceProcesses = Array.from(
                        new Set(
                          sourceInventory.map((item: any) => item.processStage).filter(Boolean),
                        ),
                      ) as string[];
                      const sourceVarieties = Array.from(
                        new Set(sourceInventory.map((item: any) => item.variety).filter(Boolean)),
                      ) as string[];
                      return (
                        <div key={silo.id}>
                          <StorageActivityCard
                            id={siloId}
                            name={silo.name}
                            type="Paddy Silo"
                            quantity={Number(silo.quantity || 0)}
                            capacity={silo.capacity}
                            processes={sourceProcesses}
                            varieties={sourceVarieties}
                            inventory={sourceInventory}
                            isSelected={selected}
                            onClick={() => {
                              if (
                                !isStorageLocationHolding(silo.activity_status, silo.drying_status)
                              )
                                return;
                              setSourceSiloIds((current) =>
                                selected
                                  ? current.filter((id) => id !== siloId)
                                  : [...current, siloId],
                              );
                              setSourceSiloQuantities((current) =>
                                selected
                                  ? Object.fromEntries(
                                      Object.entries(current).filter(([id]) => id !== siloId),
                                    )
                                  : { ...current, [siloId]: String(silo.quantity || 0) },
                              );
                              setBatchId(String(sourceBatchId(eligibleBatches[0]) || ""));
                            }}
                            viewMode="graphics"
                            siloGraphicType="paddy_silo"
                            graphicHeight="h-[170px]"
                            graphicWidth="w-[100px]"
                            activity={silo.activity_status}
                            emptyMetadataLabel=""
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
                <Card className="md:col-span-2 mt-4 w-full p-4 bg-muted/50 border border-border">
                  {sourceSiloIds.length > 0 ? (
                    <>
                      <div className="text-sm font-medium">
                        Selected silos:{" "}
                        {selectedSourceSilos.map((silo: any) => silo.name).join(", ")}
                      </div>
                      <div className="mt-2 grid gap-3 sm:grid-cols-3">
                        <div>
                          <div className="text-xs text-muted-foreground">Batch</div>
                          <div className="font-semibold">
                            {selectedCurrentSourceBatches[0]?.issue_name ||
                              sourceBatchRecord(selectedCurrentSourceBatches[0])?.batch_number}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Processes</div>
                          <div className="font-semibold">
                            {Array.from(
                              new Set(
                                selectedCurrentSourceBatches
                                  .map((item: any) => sentenceCaseProcess(item.process))
                                  .filter(Boolean),
                              ),
                            ).join(", ")}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Varieties</div>
                          <div className="font-semibold">
                            {Array.from(
                              new Set(
                                selectedCurrentSourceBatches
                                  .map(
                                    (item: any) =>
                                      sourceBatchRecord(item)?.variety || item.source_variety,
                                  )
                                  .filter(Boolean),
                              ),
                            ).join(", ")}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Filled</div>
                          <div className="font-semibold">
                            {qtl(
                              selectedSourceSilos.reduce(
                                (sum: number, silo: any) => sum + Number(silo.quantity || 0),
                                0,
                              ),
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Available</div>
                          <div className="font-semibold">
                            {qtl(
                              selectedSourceSilos.reduce(
                                (sum: number, silo: any) =>
                                  sum +
                                  Math.max(
                                    0,
                                    Number(silo.capacity || 0) - Number(silo.quantity || 0),
                                  ),
                                0,
                              ),
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Lot</div>
                          <div className="font-semibold">
                            {selectedCurrentSourceBatches[0]?.paddy_batches?.paddy_intakes?.[0]
                              ?.lot_number || "—"}
                          </div>
                        </div>
                      </div>
                      {selectedCurrentSourceBatches.length > 0 ? (
                        <div className="mt-4 space-y-3">
                          <div className="text-xs text-muted-foreground">Current batches</div>
                          {selectedCurrentSourceBatches.map((item: any) => (
                            <div
                              key={`${item.sourceSiloId}-${item.id}`}
                              className="rounded-2xl border border-border bg-slate-50 p-3"
                            >
                              {(() => {
                                const used =
                                  Number(item.used_qty || 0) +
                                  (item.production_runs ?? [])
                                    .filter(
                                      (run: any) =>
                                        String(run.paddy_silo_id) === String(item.sourceSiloId),
                                    )
                                    .reduce(
                                      (sum: number, run: any) =>
                                        sum + Number(run.paddy_used_qtl || 0),
                                      0,
                                    );
                                const remaining = Math.max(0, Number(item.issued_qty || 0) - used);
                                return (
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="font-medium">
                                      {item.issue_name ||
                                        `${item.dried_plant_batch_id ? "Dried Plant Batch" : "Input Batch"} ${sourceBatchRecord(item)?.batch_number}`}
                                    </div>
                                    <div className="text-xs text-muted-foreground">
                                      {qtl(remaining)}
                                    </div>
                                  </div>
                                );
                              })()}
                              <div className="mt-1 text-xs text-muted-foreground">
                                {sentenceCaseProcess(item.process)} ·{" "}
                                {sourceBatchRecord(item)?.variety} · Lot{" "}
                                {item.paddy_batches?.paddy_intakes?.[0]?.lot_number}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="text-sm text-muted-foreground">
                      Select one or more paddy silos to view their details.
                    </div>
                  )}
                </Card>
                <div className="md:col-span-2 mt-4 w-full space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Selected silo quantities
                  </div>
                  {sourceSiloIds.length > 0 ? (
                    sourceSiloIds.map((siloId, index) => {
                      const silo = silos.find((item: any) => String(item.id) === siloId);
                      return (
                        <div
                          key={siloId}
                          className="space-y-2 rounded-xl border border-border bg-white p-3"
                        >
                          <div className="flex items-center justify-between text-sm font-medium">
                            <span>
                              {index + 1}. {silo?.name || "Paddy Silo"}
                            </span>
                            <span className="text-muted-foreground">
                              {qtl(Number(sourceSiloQuantities[siloId] || 0))}
                            </span>
                          </div>
                          <QuickFillChips
                            value={sourceSiloQuantities[siloId]}
                            max={Number(silo?.quantity || 0)}
                            fills={[{ label: "Use Full Silo", value: Number(silo?.quantity || 0) }]}
                            onChange={(next) =>
                              setSourceSiloQuantities((current) => ({
                                ...current,
                                [siloId]: next > 0 ? String(next) : "",
                              }))
                            }
                          />
                          <Input
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={sourceSiloQuantities[siloId] || ""}
                            onChange={(event) =>
                              setSourceSiloQuantities((current) => ({
                                ...current,
                                [siloId]: event.target.value,
                              }))
                            }
                          />
                        </div>
                      );
                    })
                  ) : (
                    <div className="text-sm text-muted-foreground">
                      Select a paddy silo to enter its quantity.
                    </div>
                  )}
                </div>
                <div className="md:col-span-2">
                  <Label>{w("Select Cooker")}</Label>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {cookers.map((cooker: any) => {
                      const selected = String(cooker.id) === cookerId;
                      const operation = operations.find(
                        (item: any) =>
                          String(item.cooker_id) === String(cooker.id) &&
                          ["issued", "cooking", "completed", "unloading"].includes(item.status),
                      );
                      return (
                        <StorageActivityCard
                          key={cooker.id}
                          id={String(cooker.id)}
                          name={cooker.name}
                          type={w("Cooker")}
                          quantity={Number(cooker.quantity || 0)}
                          capacity={cooker.capacity}
                          processes={(() => {
                            const operation = operations.find(
                              (item: any) =>
                                String(item.cooker_id) === String(cooker.id) &&
                                ["issued", "cooking", "completed", "unloading"].includes(
                                  item.status,
                                ),
                            );
                            const process = operation?.process;
                            return process ? [String(process)] : [];
                          })()}
                          varieties={(() => {
                            const variety = operationMetadata(operation).variety;
                            return variety ? [String(variety)] : [];
                          })()}
                          inventory={[]}
                          isSelected={selected}
                          onClick={() => {
                            if (
                              isStorageLocationHolding(cooker.activity_status, cooker.drying_status)
                            ) {
                              setCookerId(String(cooker.id));
                              setCookerQtyTouched(false);
                              // Default to what is being sent, capped at the room left in the cooker.
                              const room = Math.max(
                                0,
                                Number(cooker.capacity || 0) - Number(cooker.quantity || 0),
                              );
                              setCookerQuantity(
                                String(issueSourceTotal > 0 ? Math.min(room, issueSourceTotal) : room),
                              );
                            }
                          }}
                          viewMode="graphics"
                          siloGraphicType={equipment}
                          graphicHeight="h-[170px]"
                          graphicWidth="w-[100px]"
                          activity={
                            operation?.status === "cooking"
                              ? w("Cooking")
                              : operation?.status === "unloading"
                                ? "Unloading"
                                : operation?.status === "issued" && !operation.transfer_completed_at
                                  ? "Loading"
                                  : cooker.activity_status || "Holding"
                          }
                          total_run_time_seconds={
                            operation ? cookerRuntimeSeconds(operation, now) : null
                          }
                          emptyMetadataLabel=""
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="md:col-span-2 mt-4 w-full space-y-2 rounded-2xl border border-border bg-slate-50 p-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {w("Selected cooker quantities")}
                  </div>
                  {selectedCooker ? (
                    <>
                      <div className="flex items-center justify-between text-sm font-medium">
                        <span>1. {selectedCooker.name}</span>
                        <span className="text-muted-foreground">
                          {qtl(Number(cookerQuantity || 0))}
                        </span>
                      </div>
                      <QuickFillChips
                        value={cookerQuantity}
                        max={cookerAvailable == null ? null : Number(cookerAvailable)}
                        fills={[
                          {
                            label: `⚡ Match Source: ${qtl(issueMatchQuantity)}`,
                            value: issueMatchQuantity,
                          },
                        ]}
                        onChange={(next) => {
                          setCookerQtyTouched(true);
                          setCookerQuantity(next > 0 ? String(next) : "");
                        }}
                      />
                      <Input
                        type="number"
                        min="0.001"
                        step="0.001"
                        value={cookerQuantity}
                        onChange={(event) => {
                          setCookerQtyTouched(true);
                          setCookerQuantity(event.target.value);
                        }}
                        placeholder="Quantity"
                      />
                    </>
                  ) : (
                    <div className="text-sm text-muted-foreground">
                      {w("Select a Cooker to enter its quantity.")}
                    </div>
                  )}
                </div>
                <div className="md:col-span-2 grid grid-cols-3 gap-3 rounded-md border border-border bg-slate-50 p-3 text-sm">
                  <div>
                    <div className="text-xs text-muted-foreground">Source total</div>
                    <div className="font-semibold">{qtl(issueSourceTotal)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Destination total</div>
                    <div className="font-semibold">{qtl(issueDestinationTotal)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Match</div>
                    <div
                      className={
                        issueHasMatch
                          ? "font-semibold text-green-600"
                          : "font-semibold text-red-600"
                      }
                    >
                      {issueHasMatch ? "✓" : "✕"}
                    </div>
                  </div>
                </div>
                {!issueHasMatch && issueSourceTotal > 0 && cookerAvailable != null && (
                  <div className="md:col-span-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                    {issueSourceTotal > Number(cookerAvailable)
                      ? w("Source total exceeds the selected Cooker's available capacity.")
                      : "Source and destination totals must match."}
                  </div>
                )}
              </div>
              <div className="md:col-span-2 mt-4 flex justify-end">
                <Button className="thumb-bar max-sm:w-full"
                  disabled={
                    isIssuing ||
                    !issueHasMatch ||
                    sourceSiloIds.length === 0 ||
                    !hasSourceIdentity ||
                    !cookerId ||
                    sourceSiloIds.some((id) => Number(sourceSiloQuantities[id] || 0) <= 0)
                  }
                  onClick={() => setConfirmOpen(true)}
                >
                  {isIssuing ? "Saving…" : w("ISSUE TO COOKER")}
                </Button>
              </div>
            </Card>
          </TabsContent>
          <TabsContent value="active-batches" className="space-y-4">
            <div>
              <Label className="text-lg font-semibold">Active Batches</Label>
              <div className="mt-3 space-y-4">
                {operations.filter(
                  (operation: any) =>
                    ["issued", "cooking", "completed", "unloading"].includes(operation.status) &&
                    !operation.transfer_completed_at,
                ).length > 0 || activeCookerHoldingEntries.length > 0 ? (
                  <>
                    {activeCookerHoldingEntries.map((entry: any) => {
                      const plantBatch = plantBatches.find(
                        (batch: any) => String(batch.id) === String(entry.plant_batch_id),
                      );
                      const cooker = cookers.find(
                        (item: any) => String(item.id) === String(entry.cooker_id),
                      );
                      const sources = cookerHoldingSources.filter(
                        (source: any) =>
                          String(source.plant_batch_id) === String(entry.plant_batch_id),
                      );
                      const sourceNames = sources
                        .map(
                          (source: any) =>
                            silos.find(
                              (silo: any) => String(silo.id) === String(source.source_silo_id),
                            )?.name,
                        )
                        .filter(Boolean);
                      const plantBatchAnalysisRecords =
                        pendingAnalysisByPlantBatchId.get(String(entry.plant_batch_id)) ?? [];
                      return (
                        <Card
                          key={`holding-${entry.id}`}
                          className="border-blue-200 bg-blue-50 p-4"
                        >
                          <div className="flex items-start justify-between border-b border-blue-200 pb-3">
                            <div>
                              <div className="text-lg font-semibold">
                                PLANT BATCH PB{plantBatch?.plant_batch_number ?? "—"}
                              </div>
                              <div className="mt-1 text-xs text-muted-foreground">
                                {cooker?.name || w("Cooker")} · Waiting for Transfer Complete
                              </div>
                            </div>
                            <Badge variant="secondary">{qtl(entry.quantity)} TOTAL</Badge>
                          </div>
                          <div className="mt-3 grid gap-3 rounded-md border border-blue-200 bg-blue-100/70 p-3 text-sm sm:grid-cols-2">
                            <div>
                              <div className="font-semibold text-slate-700">SOURCE</div>
                              <div>{sourceNames.join(", ") || "Paddy Silo"}</div>
                              <div className="text-muted-foreground">
                                Quantity: {qtl(entry.quantity)}
                              </div>
                            </div>
                            <div>
                              <div className="font-semibold text-slate-700">DESTINATION</div>
                              <div>{cooker?.name || w("Cooker")}</div>
                              <div className="text-muted-foreground">
                                Entered:{" "}
                                {entry.entered_at
                                  ? new Date(entry.entered_at).toLocaleString(getIntlLocale())
                                  : "—"}
                              </div>
                            </div>
                          </div>
                          <div className="mt-3 rounded-md border border-blue-200 bg-white/80 p-3 text-sm">
                            <div>
                              <span className="font-semibold text-slate-700">Process:</span>{" "}
                              {sentenceCaseProcess(plantBatch?.process) || "—"}
                              <span className="ml-4 font-semibold text-slate-700">Variety:</span>{" "}
                              {plantBatch?.variety || "—"}
                            </div>
                          </div>
                          <BatchHistory batchId={entry.plant_batch_id} className="mt-3" />
                          <div className="mt-3 rounded-md border border-blue-200 bg-white/80 p-3 text-sm">
                            <div className="font-semibold text-slate-700">{w("COOKING HISTORY")}</div>
                            <div className="mt-1 text-muted-foreground">
                              {w("No cooker run history recorded yet.")}
                            </div>
                            <div className="mt-3 flex items-center justify-between gap-2">
                              <div className="font-semibold text-slate-700">ANALYSIS</div>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-no-card-flip="true"
                                data-analysis-dialog-trigger="true"
                                data-testid="open-plant-batch-analysis"
                                onClick={() => {
                                  setAnalysisBatch({
                                    plantBatchId: entry.plant_batch_id,
                                    batchNumber: plantBatch?.plant_batch_number,
                                    batchType: "plant",
                                    beforeOnly: true,
                                  });
                                }}
                                disabled={isSavingAnalysis}
                              >
                                + ADD ANALYSIS
                              </Button>
                            </div>
                            {plantBatchAnalysisRecords.length > 0 ? (
                              <div className="mt-1 overflow-x-auto">
                                <table className="w-full border-collapse text-xs">
                                  <thead>
                                    <tr className="border-b border-blue-200">
                                      <th className="py-1 text-left">Stage</th>
                                      <th className="py-1 text-center">Broken (%)</th>
                                      <th className="py-1 text-center">Rice (%)</th>
                                      <th className="py-1 text-center">Discolour Grain (%)</th>
                                      <th className="py-1 text-center">Moisture (%)</th>
                                      <th className="py-1 text-right">Recorded</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {plantBatchAnalysisRecords.map((record: any) => (
                                      <tr key={record.id} className="border-b border-blue-100">
                                        <td className="py-1">
                                          {record.stage === "before"
                                            ? w("Before Cooking")
                                            : record.stage === "during"
                                              ? w("During Cooking")
                                              : w("After Cooking")}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.broken != null ? `${record.broken}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.rice != null ? `${record.rice}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.discolour_grain != null
                                            ? `${record.discolour_grain}%`
                                            : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.moisture != null ? `${record.moisture}%` : "—"}
                                        </td>
                                        <td className="py-1 text-right text-muted-foreground">
                                          {record.created_at
                                            ? new Date(record.created_at).toLocaleString(
                                                getIntlLocale(),
                                              )
                                            : "—"}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="mt-1 text-muted-foreground">No analysis recorded</div>
                            )}
                          </div>
                          <Button
                            type="button"
                            className="mt-3 w-full bg-green-600 hover:bg-green-700 thumb-bar"
                            disabled={isCompletingIssue}
                            onClick={() => void completeCleanCookerTransfer(entry.id)}
                          >
                            {isCompletingIssue ? "Completing…" : "TRANSFER COMPLETE"}
                          </Button>
                        </Card>
                      );
                    })}
                    {operations
                      .filter(
                        (operation: any) =>
                          ["issued", "cooking", "completed", "unloading"].includes(
                            operation.status,
                          ) && !operation.transfer_completed_at,
                      )
                      .map((operation: any) => {
                        const cooker = cookers.find(
                          (item: any) => String(item.id) === String(operation.cooker_id),
                        );
                        const sourceBatch = sourceBatchRecord(operation);
                        const cookedBatch = firstRelation(operation.cooked_plant_batches);
                        const cookerPlantBatch = firstRelation(operation.cooker_plant_batches);
                        const analysisBatch =
                          operation.status === "issued"
                            ? cookerPlantBatch
                            : (cookedBatch ?? cookerPlantBatch);
                        const plantBatchNumber = sourcePlantBatchNumber(operation, plantBatches);
                        const cookerRunHistory = operation.cooker_runs ?? [];
                        const sourceRows = cookerSourceRows(operation, silos, plantBatches);
                        const sourcePlantBatchId =
                          sourceRows.find((source: any) => source.plantBatchId)?.plantBatchId ??
                          plantBatches.find(
                            (batch: any) =>
                              String(batch.plant_batch_number) === String(plantBatchNumber),
                          )?.id ??
                          null;
                        const operationAnalysisRecords =
                          operation.status === "issued"
                            ? (pendingAnalysisByPlantBatchId.get(String(sourcePlantBatchId)) ?? [])
                            : (analysisBatch?.cooker_analysis_records ?? []).filter(
                                (record: any) => record.analysis_scope !== "combined",
                              );
                        const sourceProcess = operation.source_process || operation.process || "—";
                        const sourceVariety =
                          sourceBatch?.variety || operation.source_variety || "—";
                        const cookerHasCurrentBatch = Number(cooker?.quantity || 0) > 0;
                        const destinationProcess = cookerHasCurrentBatch
                          ? operation.process || "—"
                          : "—";
                        const destinationVariety = cookerHasCurrentBatch ? sourceVariety : "—";
                        return (
                          <Card key={operation.id} className="border-blue-200 bg-blue-50 p-4">
                            <div className="space-y-3">
                              <div className="flex items-start justify-between border-b border-blue-200 pb-3">
                                <div>
                                  <div className="text-lg font-semibold">
                                    PLANT BATCH PB{plantBatchNumber ?? "—"}
                                  </div>
                                  <div className="mt-1 text-xs text-muted-foreground">
                                    {w("Paddy Silo → Cooker")}
                                  </div>
                                  <div className="mt-1 text-xs text-muted-foreground">
                                    Plant Batches:{" "}
                                    {Array.from(
                                      new Set(
                                        sourceRows
                                          .map((source: any) => source.plantBatchNumber)
                                          .filter(
                                            (number: number | null | undefined) => number != null,
                                          ),
                                      ),
                                    )
                                      .map((number) => `PB${number}`)
                                      .join(", ") || "—"}
                                  </div>
                                  <div className="mt-1 text-xs text-muted-foreground">
                                    Transfer Started:{" "}
                                    {operation.issued_at
                                      ? new Date(operation.issued_at).toLocaleString(
                                          getIntlLocale(),
                                        )
                                      : "—"}
                                  </div>
                                </div>
                                <Badge variant="secondary">
                                  {qtl(operation.quantity)} → {qtl(operation.quantity)} ✓
                                </Badge>
                              </div>
                              <div className="grid gap-3 rounded-md border border-blue-200 bg-blue-100/70 p-3 text-sm sm:grid-cols-2">
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div>
                                    <div className="font-semibold text-slate-700">SOURCE</div>
                                    <div>Process: {sourceProcess}</div>
                                    <div>Variety: {sourceVariety}</div>
                                  </div>
                                  <div>
                                    <div className="font-semibold text-slate-700">DESTINATION</div>
                                    <div>Process: {destinationProcess}</div>
                                    <div>Variety: {destinationVariety}</div>
                                  </div>
                                </div>
                              </div>
                              <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                  <div className="mb-2 text-xs text-muted-foreground">
                                    From Silos
                                  </div>
                                  {sourceRows.map((source: any) => (
                                    <div key={source.sourceKey} className="mb-2 last:mb-0">
                                      <Badge variant="outline" className="mb-1">
                                        {source.label}
                                      </Badge>
                                      <div className="font-medium">{source.name}</div>
                                      <div className="font-medium">
                                        PLANT BATCH{" "}
                                        {source.plantBatchNumber != null
                                          ? `PB${source.plantBatchNumber}`
                                          : "PB—"}
                                      </div>
                                      <div className="text-muted-foreground">
                                        {qtl(source.quantity)}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                                <div>
                                  <div className="mb-2 text-xs text-muted-foreground">
                                    {w("To Cookers")}
                                  </div>
                                  <Badge variant="outline" className="mb-1">
                                    {w("Cooker")}
                                  </Badge>
                                  <div className="font-medium">{cooker?.name || w("Cooker")}</div>
                                  <div className="text-muted-foreground">
                                    {qtl(operation.quantity)}
                                  </div>
                                </div>
                              </div>
                              {sourceRows.some(
                                (source: any) =>
                                  (
                                    dryerAnalysisByBatchId.get(String(source.driedPlantBatchId)) ??
                                    []
                                  ).length > 0,
                              ) && (
                                <div className="mt-3 rounded border border-blue-200 bg-white/80 p-3 text-xs">
                                  <div className="mb-2 text-sm font-semibold">DRYER ANALYSIS</div>
                                  <div className="overflow-x-auto">
                                    <table className="w-full border-collapse">
                                      <thead>
                                        <tr className="border-b border-blue-200">
                                          <th className="py-1 text-left">Stage</th>
                                          <th className="py-1 text-center">Broken (%)</th>
                                          <th className="py-1 text-center">Rice (%)</th>
                                          <th className="py-1 text-center">Discolour Grain (%)</th>
                                          <th className="py-1 text-center">Moisture (%)</th>
                                          <th className="py-1 text-right">Recorded</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {sourceRows.flatMap(
                                          (source: any) =>
                                            dryerAnalysisByBatchId
                                              .get(String(source.driedPlantBatchId))
                                              ?.map((record: any) => (
                                                <tr
                                                  key={`${source.driedPlantBatchId}-${record.id}`}
                                                  className="border-b border-blue-100"
                                                >
                                                  <td className="py-1">
                                                    {record.stage === "before"
                                                      ? "Before Drying"
                                                      : record.stage === "during"
                                                        ? "During Drying"
                                                        : "After Drying"}
                                                  </td>
                                                  <td className="py-1 text-center">
                                                    {record.broken != null
                                                      ? `${record.broken}%`
                                                      : "—"}
                                                  </td>
                                                  <td className="py-1 text-center">
                                                    {record.rice != null ? `${record.rice}%` : "—"}
                                                  </td>
                                                  <td className="py-1 text-center">
                                                    {record.discolour_grain != null
                                                      ? `${record.discolour_grain}%`
                                                      : "—"}
                                                  </td>
                                                  <td className="py-1 text-center">
                                                    {record.moisture != null
                                                      ? `${record.moisture}%`
                                                      : "—"}
                                                  </td>
                                                  <td className="py-1 text-right text-muted-foreground">
                                                    {record.created_at
                                                      ? new Date(record.created_at).toLocaleString(
                                                          "en-IN",
                                                        )
                                                      : "—"}
                                                  </td>
                                                </tr>
                                              )) ?? [],
                                        )}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                              <div className="rounded border border-blue-200 bg-white/80 p-3 text-xs">
                                <div className="mb-2 text-sm font-semibold">{w("COOKING HISTORY")}</div>
                                {cookerRunHistory.length === 0 ? (
                                  <div className="mb-3 text-xs text-muted-foreground">
                                    {w("No cooker run history recorded yet.")}
                                  </div>
                                ) : (
                                  <div className="mb-2 space-y-1 text-xs text-muted-foreground">
                                    {cookerRunHistory.map((run: any, index: number) => (
                                      <div key={run.id || index}>
                                        {w("Cook")} {index + 1}:{" "}
                                        {run.started_at
                                          ? new Date(run.started_at).toLocaleString(getIntlLocale())
                                          : "—"}
                                        {run.ended_at
                                          ? ` → ${new Date(run.ended_at).toLocaleString(getIntlLocale())}`
                                          : ""}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div className="font-semibold">ANALYSIS</div>
                                {operationAnalysisRecords.length > 0 ? (
                                  <div className="overflow-x-auto">
                                    <table className="w-full border-collapse text-xs">
                                      <thead>
                                        <tr className="border-b border-blue-200">
                                          <th className="py-1 text-left">Stage</th>
                                          <th className="py-1 text-center">Broken (%)</th>
                                          <th className="py-1 text-center">Rice (%)</th>
                                          <th className="py-1 text-center">Discolour Grain (%)</th>
                                          <th className="py-1 text-center">Moisture (%)</th>
                                          <th className="py-1 text-right">Recorded</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {[...operationAnalysisRecords]
                                          .sort(
                                            (a: any, b: any) =>
                                              new Date(a.created_at ?? 0).getTime() -
                                              new Date(b.created_at ?? 0).getTime(),
                                          )
                                          .map((record: any) => (
                                            <tr
                                              key={record.id}
                                              className="border-b border-blue-100"
                                            >
                                              <td className="py-1">
                                                {record.stage === "before"
                                                  ? w("Before Cooking")
                                                  : record.stage === "during"
                                                    ? w("During Cooking")
                                                    : w("After Cooking")}
                                              </td>
                                              <td className="py-1 text-center">
                                                {record.broken != null ? `${record.broken}%` : "—"}
                                              </td>
                                              <td className="py-1 text-center">
                                                {record.rice != null ? `${record.rice}%` : "—"}
                                              </td>
                                              <td className="py-1 text-center">
                                                {record.discolour_grain != null
                                                  ? `${record.discolour_grain}%`
                                                  : "—"}
                                              </td>
                                              <td className="py-1 text-center">
                                                {record.moisture != null
                                                  ? `${record.moisture}%`
                                                  : "—"}
                                              </td>
                                              <td className="py-1 text-right text-muted-foreground">
                                                {record.created_at
                                                  ? new Date(record.created_at).toLocaleString(
                                                      "en-IN",
                                                    )
                                                  : "—"}
                                              </td>
                                            </tr>
                                          ))}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : (
                                  <div>No analysis recorded</div>
                                )}
                                {(analysisBatch?.id || sourcePlantBatchId) && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    className="mt-3 w-full"
                                    data-no-card-flip="true"
                                    data-analysis-dialog-trigger="true"
                                    data-testid="open-plant-batch-analysis"
                                    onClick={() =>
                                      setAnalysisBatch(
                                        operation.status === "issued" &&
                                          !(operation.cooker_runs ?? []).length
                                          ? {
                                              plantBatchId: sourcePlantBatchId,
                                              batchNumber: plantBatchNumber,
                                              batchType: "plant",
                                              beforeOnly: true,
                                            }
                                          : {
                                              id: analysisBatch.id,
                                              batchNumber: analysisBatch.batch_number,
                                              batchType:
                                                operation.status === "cooking"
                                                  ? "plant"
                                                  : cookedBatch
                                                    ? "cooked"
                                                    : "plant",
                                              beforeOnly:
                                                operation.status === "issued" &&
                                                !(operation.cooker_runs ?? []).length,
                                              combined:
                                                operation.status === "issued" &&
                                                !(operation.cooker_runs ?? []).length,
                                            },
                                      )
                                    }
                                    disabled={isSavingAnalysis}
                                  >
                                    + ADD ANALYSIS
                                  </Button>
                                )}
                              </div>
                              {operation.status === "issued" &&
                                !operation.transfer_completed_at && (
                                  <Button
                                    type="button"
                                    className="mt-3 w-full bg-green-600 hover:bg-green-700 thumb-bar"
                                    disabled={isCompletingIssue}
                                    onClick={() => void completeIssue(String(operation.id))}
                                  >
                                    {isCompletingIssue ? "Completing…" : "TRANSFER COMPLETE"}
                                  </Button>
                                )}
                            </div>
                          </Card>
                        );
                      })}
                  </>
                ) : (
                  <div className="text-sm text-muted-foreground">No active batches</div>
                )}
              </div>
            </div>
          </TabsContent>
          <TabsContent value="transferred-batches" className="space-y-4">
            <div>
              <Label className="text-lg font-semibold">TRANSFERRED BATCHES</Label>
              <div className="mt-3 space-y-4">
                {transferredCookerHoldingEntries.map((entry: any) => {
                  const plantBatch = plantBatches.find(
                    (batch: any) => String(batch.id) === String(entry.plant_batch_id),
                  );
                  const cooker = cookers.find(
                    (item: any) => String(item.id) === String(entry.cooker_id),
                  );
                  const sourceNames = cookerHoldingSources
                    .filter(
                      (source: any) => String(source.plant_batch_id) === String(entry.plant_batch_id),
                    )
                    .map(
                      (source: any) =>
                        silos.find((silo: any) => String(silo.id) === String(source.source_silo_id))
                          ?.name,
                    )
                    .filter(Boolean);
                  return (
                    <Card key={`transferred-holding-${entry.id}`} className="border-green-200 bg-green-50 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-lg font-semibold leading-tight">
                            PLANT BATCH PB{plantBatch?.plant_batch_number ?? "—"}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {sourceNames.join(", ") || "Paddy Silo"} → {cooker?.name || w("Cooker")} ·
                            {w("Waiting for Start Cooking")}
                          </div>
                          <div className="mt-1 text-xs font-semibold text-green-700">
                            Transfer Completed:{" "}
                            {new Date(entry.transferred_at).toLocaleString(getIntlLocale())}
                          </div>
                        </div>
                        <Badge variant="secondary">{qtl(entry.quantity)} TRANSFERRED</Badge>
                      </div>
                      <div className="mt-3 rounded-md border border-green-200 bg-green-100/70 px-3 py-2 text-sm">
                        <span className="font-semibold text-slate-700">PROCESS:</span>{" "}
                        {sentenceCaseProcess(plantBatch?.process) || "—"}
                        <span className="ml-6 font-semibold text-slate-700">VARIETY:</span>{" "}
                        {plantBatch?.variety || "—"}
                      </div>
                      <BatchHistory batchId={entry.plant_batch_id} className="mt-3" />
                    </Card>
                  );
                })}
                {operations
                  .filter((operation: any) => operation.transfer_completed_at)
                  .map((operation: any) => {
                    const cooker = cookers.find(
                      (item: any) => String(item.id) === String(operation.cooker_id),
                    );
                    const sourceBatch = sourceBatchRecord(operation);
                    const cookerBatch = firstRelation(operation.cooker_plant_batches);
                    const cookerRunHistory = operation.cooker_runs ?? [];
                    const analysisRecords = [...(cookerBatch?.cooker_analysis_records ?? [])].sort(
                      (a: any, b: any) =>
                        new Date(a.created_at ?? 0).getTime() -
                        new Date(b.created_at ?? 0).getTime(),
                    );
                    const sourceRows = cookerSourceRows(operation, silos, plantBatches);
                    const plantBatchNumbers = Array.from(
                      new Set(
                        sourceRows
                          .map((source: any) => source.plantBatchNumber)
                          .filter((number: number | null | undefined) => number != null),
                      ),
                    );
                    return (
                      <Card
                        key={`transfer-${operation.id}`}
                        className="border-green-200 bg-green-50 p-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between">
                            <div>
                              <div className="text-lg font-semibold leading-tight">
                                {plantBatchNumbers.length === 1
                                  ? `PLANT BATCH PB${plantBatchNumbers[0]}`
                                  : `PLANT BATCHES ${plantBatchNumbers.map((number) => `PB${number}`).join(", ")}`}
                              </div>
                              <div className="mt-1 text-xs text-muted-foreground">
                                {w("Paddy Silo → Cooker")}
                              </div>
                              <div className="mt-1 text-xs text-muted-foreground">
                                Transfer Started:{" "}
                                {operation.issued_at
                                  ? new Date(operation.issued_at).toLocaleString(getIntlLocale())
                                  : "—"}
                              </div>
                              <div className="mt-1 text-xs font-semibold text-green-700">
                                Transfer Completed:{" "}
                                {new Date(operation.transfer_completed_at).toLocaleString(
                                  getIntlLocale(),
                                )}
                              </div>
                            </div>
                            <Badge variant="secondary">TRANSFERRED</Badge>
                          </div>

                          <div className="rounded-md border border-green-200 bg-green-100/70 px-3 py-2 text-sm">
                            <div className="flex flex-wrap gap-x-6 gap-y-2">
                              <div>
                                <span className="font-semibold text-slate-700">PROCESS:</span>{" "}
                                <span className="text-slate-800">{sentenceCaseProcess(operation.process) || "—"}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-slate-700">VARIETY:</span>{" "}
                                <span className="text-slate-800">
                                  {sourceBatch?.variety || operation.source_variety || "—"}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="grid gap-3 rounded-md border border-green-200 bg-white/70 p-3 text-xs sm:grid-cols-2">
                            <div>
                              <div className="font-medium text-slate-700">Source</div>
                              <div>Process: {sentenceCaseProcess(operation.process)}</div>
                              <div>
                                Variety: {sourceBatch?.variety || operation.source_variety || "—"}
                              </div>
                            </div>
                            <div>
                              <div className="font-medium text-slate-700">
                                Destination at completion
                              </div>
                              <div>Process: {sentenceCaseProcess(operation.process)}</div>
                              <div>
                                Variety: {sourceBatch?.variety || operation.source_variety || "—"}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3 text-sm">
                            <div>
                              <div className="mb-2 text-xs text-muted-foreground">From Silos</div>
                              {sourceRows.map((source: any) => (
                                <div key={source.sourceKey} className="mb-2 last:mb-0">
                                  <Badge variant="outline" className="mb-1">
                                    {source.label}
                                  </Badge>
                                  <div className="font-medium">{source.name}</div>
                                  <div className="text-muted-foreground">
                                    {qtl(source.quantity)}
                                  </div>
                                </div>
                              ))}
                            </div>
                            <div>
                              <div className="mb-2 text-xs text-muted-foreground">{w("To Cookers")}</div>
                              <Badge variant="outline" className="mb-1">
                                {w("Cooker")}
                              </Badge>
                              <div className="font-medium">{cooker?.name || w("Cooker")}</div>
                              <div className="text-muted-foreground">{qtl(operation.quantity)}</div>
                            </div>
                          </div>

                          <BatchHistory batchId={operation.id} />
                          <div className="rounded border border-green-200 bg-white/60 p-3 text-xs text-muted-foreground">
                            <div className="mb-2 font-medium text-slate-700">{w("COOKING HISTORY")}</div>
                            {cookerRunHistory.length === 0 ? (
                              <div>{w("No cooker run history recorded yet.")}</div>
                            ) : (
                              <div className="space-y-2">
                                {cookerRunHistory.map((run: any, index: number) => (
                                  <div key={run.id || index}>
                                    <div className="font-medium text-slate-700">
                                      {w("Cook")} {index + 1}
                                    </div>
                                    <div>
                                      Started:{" "}
                                      {run.started_at
                                        ? new Date(run.started_at).toLocaleString(getIntlLocale())
                                        : "—"}
                                    </div>
                                    <div>
                                      Ended:{" "}
                                      {run.ended_at
                                        ? new Date(run.ended_at).toLocaleString(getIntlLocale())
                                        : "—"}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="mt-3 mb-2 font-medium text-slate-700">ANALYSIS</div>
                            {analysisRecords.length === 0 ? (
                              <div>No analysis recorded</div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-xs">
                                  <thead>
                                    <tr className="border-b border-green-200">
                                      <th className="py-1 text-left">Stage</th>
                                      <th className="py-1 text-center">Broken (%)</th>
                                      <th className="py-1 text-center">Rice (%)</th>
                                      <th className="py-1 text-center">Discolour Grain (%)</th>
                                      <th className="py-1 text-center">Moisture (%)</th>
                                      <th className="py-1 text-right">Recorded</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {analysisRecords.map((record: any) => (
                                      <tr key={record.id} className="border-b border-green-100">
                                        <td className="py-1">{record.stage}</td>
                                        <td className="py-1 text-center">
                                          {record.broken != null ? `${record.broken}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.rice != null ? `${record.rice}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.discolour_grain != null
                                            ? `${record.discolour_grain}%`
                                            : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.moisture != null ? `${record.moisture}%` : "—"}
                                        </td>
                                        <td className="py-1 text-right">
                                          {record.created_at
                                            ? new Date(record.created_at).toLocaleString(
                                                getIntlLocale(),
                                              )
                                            : "—"}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                {unloadHistory.filter((entry: any) => entry.status === "completed").length > 0 ? (
                  unloadHistory
                    .filter((entry: any) => entry.status === "completed")
                    .map((entry: any) => (
                      <Card key={entry.id} className="border-green-200 bg-green-50 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-lg font-semibold">
                              COOKED BATCH {entry.cooked_plant_batches?.batch_number || ""}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              Transfer completed:{" "}
                              {entry.completed_at
                                ? new Date(entry.completed_at).toLocaleString()
                                : ""}
                            </div>
                          </div>
                          <Badge variant="secondary">TRANSFERRED</Badge>
                        </div>
                        <div className="mt-3 grid gap-3 rounded-md border border-green-200 bg-white/70 p-3 text-sm sm:grid-cols-2">
                          <div>
                            <div className="font-semibold">SOURCE</div>
                            <div>
                              Process: {sentenceCaseProcess(entry.cooked_plant_batches?.process)}
                            </div>
                            <div>Variety: {entry.cooked_plant_batches?.variety || ""}</div>
                            <div>
                              {w("Cooker:")}{" "}
                              {cookers.find(
                                (item: any) => String(item.id) === String(entry.cooker_id),
                              )?.name || ""}
                            </div>
                          </div>
                          <div>
                            <div className="font-semibold">TRANSFER</div>
                            <div>Quantity: {qtl(entry.unload_quantity)}</div>
                            <div>
                              Unloaded: {qtl(entry.cooked_plant_batches?.unloaded_quantity)}
                            </div>
                            <div>
                              Remaining: {qtl(entry.cooked_plant_batches?.remaining_quantity)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 space-y-1 text-xs">
                          {(entry.cooker_unload_destinations ?? []).map((destination: any) => (
                            <div key={destination.id}>
                              Destination:{" "}
                              {destinations.find(
                                (item: any) =>
                                  String(item.id) === String(destination.target_silo_id),
                              )?.name || ""}{" "}
                              · {qtl(destination.quantity)}
                            </div>
                          ))}
                        </div>
                      </Card>
                    ))
                ) : operations.some((operation: any) => operation.transfer_completed_at) ||
                  transferredCookerHoldingEntries.length > 0 ? null : (
                  <div className="text-sm text-muted-foreground">No transferred batches</div>
                )}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      ) : (
        <>
          <div className={`space-y-4 ${tab === "cooker" ? "" : "hidden"}`}>
            {tab === "cooker" && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {cookersWithCurrentBatches.map((cooker: any) => (
                  <CookerCard
                    key={`${cooker.id}-${cooker.operationId}`}
                    cooker={cooker}
                    operations={operations}
                    sourceSilos={silos}
                    plantBatches={plantBatches}
                    holdingEntries={cookerHoldingEntries}
                    dryerRuns={dryerRuns}
                    operationId={cooker.operationId}
                    onRefresh={refresh}
                  />
                ))}
              </div>
            )}
          </div>
          <div className={`space-y-4 ${tab === "unload-to-silo" ? "" : "hidden"}`}>
            {tab === "unload-to-silo" && (
              <Tabs value={unloadSubTab} onValueChange={setUnloadSubTab} className="space-y-4">
                <TabsList className="w-fit">
                  <TabsTrigger value="cooked-batches">{w("Cooked Batches")}</TabsTrigger>
                  <TabsTrigger value="active-unload">Active Batches</TabsTrigger>
                  <TabsTrigger value="transferred">Transferred Batches</TabsTrigger>
                </TabsList>
                <TabsContent value="cooked-batches">
                  <Card className="p-4">
                    <div className="mb-4 space-y-2">
                      <Label>{w("Cookers")}</Label>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {cookers.map((cooker: any) => (
                          <CookerCard
                            key={cooker.id}
                            cooker={cooker}
                            operations={operations}
                            sourceSilos={silos}
                            plantBatches={plantBatches}
                            holdingEntries={cookerHoldingEntries}
                            dryerRuns={dryerRuns}
                            onRefresh={refresh}
                            selectable
                            selected={String(cooker.id) === selectedUnloadCookerId}
                            onSelect={() => {
                              const cookerId = String(cooker.id);
                              setSelectedUnloadCookerId((current) => {
                                const isCurrentlySelected = current === cookerId;
                                if (isCurrentlySelected) {
                                  setUnloadOperationId("");
                                  return "";
                                }

                                const firstBatch = unloadableOperations
                                  .filter(
                                    (operation: any) => String(operation.cooker_id) === cookerId,
                                  )
                                  .sort((a: any, b: any) => {
                                    const statusPriority = (status: string) =>
                                      status === "completed" ? 0 : status === "unloading" ? 1 : 2;
                                    return (
                                      statusPriority(a.status) - statusPriority(b.status) ||
                                      new Date(b.issued_at || 0).getTime() -
                                        new Date(a.issued_at || 0).getTime()
                                    );
                                  })
                                  .find((operation: any) => {
                                    const cookedBatch =
                                      firstRelation(operation.cooked_plant_batches) ||
                                      firstRelation(operation.cooker_plant_batches);
                                    return (
                                      Number(cookedBatch?.remaining_quantity || 0) > 0 ||
                                      Number(cooker.quantity || 0) > 0
                                    );
                                  });
                                setUnloadOperationId(String(firstBatch?.id || ""));
                                return cookerId;
                              });
                            }}
                          />
                        ))}
                      </div>
                      <div className="rounded-2xl border border-border bg-slate-50 p-4">
                        <div className="text-xs text-muted-foreground">{w("Selected cooker")}</div>
                        {selectedUnloadCooker ? (
                          <>
                            <div className="font-semibold">{selectedUnloadCooker.name}</div>
                            <div className="text-sm text-muted-foreground">
                              {w("Current cooked batches:")} {unloadableOperations.length}
                            </div>
                            <div className="mt-3 space-y-2 rounded-xl border border-border bg-white p-3">
                              <div className="flex items-center justify-between text-sm font-medium">
                                <span>1. {selectedUnloadCooker.name}</span>
                                <span className="text-muted-foreground">
                                  Available {qtl(unloadSourceTotal)}
                                </span>
                              </div>
                              <QuickFillChips
                                value={unloadQuantity}
                                max={unloadSourceTotal}
                                fills={[{ label: w("Use Full Cooker"), value: unloadSourceTotal }]}
                                onChange={(next) => setUnloadQuantity(next > 0 ? String(next) : "")}
                              />
                              <Input
                                type="number"
                                min="0.001"
                                step="0.001"
                                value={unloadQuantity}
                                onChange={(event) => setUnloadQuantity(event.target.value)}
                                placeholder="Quantity to unload"
                              />
                            </div>
                          </>
                        ) : (
                          <div className="text-sm text-muted-foreground">
                            {w("Select a Cooker to enter its quantity.")}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-4">
                      <div className="space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
                        <Label>{w("Cooked Batches")}</Label>
                        {selectedUnloadCookerId ? (
                          unloadableOperations.map((operation: any) => {
                            const cookedBatch =
                              firstRelation(operation.cooked_plant_batches) ||
                              firstRelation(operation.cooker_plant_batches);
                            const cooker = cookers.find(
                              (item: any) => String(item.id) === String(operation.cooker_id),
                            );
                            return (
                              <Button
                                key={operation.id}
                                type="button"
                                variant={
                                  String(unloadOperation?.id) === String(operation.id)
                                    ? "default"
                                    : "outline"
                                }
                                className="w-full justify-between"
                                onClick={() => setUnloadOperationId(String(operation.id))}
                              >
                                {cooker?.name || w("Cooker")} · CB-{cookedBatch?.batch_number || "—"}
                                <span>{qtl(cookedBatch?.remaining_quantity)}</span>
                              </Button>
                            );
                          })
                        ) : (
                          <div className="rounded-2xl border border-dashed border-border bg-white p-4 text-sm text-muted-foreground">
                            {w("Select a Cooker above to view its cooked batches.")}
                          </div>
                        )}
                      </div>
                      {unloadOperation && unloadBatch ? (
                        <div className="space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
                          <div className="rounded-2xl border border-border bg-white p-4">
                            <div className="font-semibold text-base">{unloadBatchType}</div>
                            <div className="text-sm text-muted-foreground">
                              Batch {unloadBatch.batch_number || "—"} • {qtl(unloadSourceTotal)}
                            </div>
                          </div>
                          <div className="space-y-2 rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">
                            <div className="font-medium">{w("Cooker Details")}</div>
                            <div>{w("Cooker")}: {selectedUnloadCooker?.name || w("Cooker")}</div>
                            <div>Current Quantity: {qtl(unloadSourceTotal)}</div>
                            {unloadMetadata.process && <div>Process: {unloadMetadata.process}</div>}
                            {unloadMetadata.variety && <div>Variety: {unloadMetadata.variety}</div>}
                          </div>
                          <div className="space-y-2 rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">
                            <div className="font-medium">Source Plant Batches</div>
                            {unloadSourceRows.map((source: any, index: number) => (
                              <div
                                key={`${source.name}-${index}`}
                                className="border-t border-slate-200 pt-2 first:border-t-0 first:pt-0"
                              >
                                <div className="font-semibold text-slate-700">
                                  {source.plantBatchNumber != null
                                    ? `Plant Batch ${source.plantBatchNumber}`
                                    : source.batchNumber}
                                </div>
                                <div>Qty: {qtl(source.quantity)}</div>
                                <div>Process: {sentenceCaseProcess(source.process) || "—"}</div>
                                <div>Variety: {source.variety || "—"}</div>
                              </div>
                            ))}
                          </div>
                          <BatchHistory batchId={unloadOperation?.id} className="rounded-2xl p-4" />
                          <div className="space-y-2 rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">
                            <div className="font-medium">{w("Cooker Run History")}</div>
                            {unloadRunHistory.length === 0 ? (
                              <div>{w("No cooker run history recorded yet.")}</div>
                            ) : (
                              unloadRunHistory.map((run: any, index: number) => (
                                <div
                                  key={run.id || index}
                                  className="border-t border-slate-200 pt-2 first:border-t-0 first:pt-0"
                                >
                                  <div className="font-semibold text-slate-700">
                                    Cycle {index + 1}
                                  </div>
                                  <div>
                                    Started:{" "}
                                    {run.started_at
                                      ? new Date(run.started_at).toLocaleString(getIntlLocale())
                                      : "—"}
                                  </div>
                                  <div>
                                    Ended:{" "}
                                    {run.ended_at
                                      ? new Date(run.ended_at).toLocaleString(getIntlLocale())
                                      : "—"}
                                  </div>
                                  <div>
                                    Duration: {formatDurationSeconds(runDurationSeconds(run))}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                          <div className="space-y-2 rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-medium">{w("Cooking Batch Analysis")}</div>
                              {(unloadCookedBatch?.id || unloadCookerPlantBatch?.id) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setAnalysisBatch({
                                      id: unloadCookedBatch?.id || unloadCookerPlantBatch?.id,
                                      batchNumber:
                                        unloadCookedBatch?.batch_number ||
                                        unloadCookerPlantBatch?.batch_number,
                                      batchType: unloadCookedBatch ? "cooked" : "plant",
                                      beforeOnly:
                                        !unloadCookedBatch &&
                                        !(unloadOperation?.cooker_runs ?? []).length,
                                    })
                                  }
                                >
                                  + ADD ANALYSIS
                                </Button>
                              )}
                            </div>
                            {unloadAnalysisRecords.length === 0 ? (
                              <div>No analysis records yet.</div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-xs">
                                  <thead>
                                    <tr className="border-b border-slate-200">
                                      <th className="py-1 text-left">Stage</th>
                                      <th className="py-1 text-center">Broken (%)</th>
                                      <th className="py-1 text-center">Rice (%)</th>
                                      <th className="py-1 text-center">Moisture (%)</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {unloadAnalysisRecords.map((record: any) => (
                                      <tr key={record.id} className="border-b border-slate-100">
                                        <td className="py-1">
                                          {record.stage === "before"
                                            ? w("Before Cooking")
                                            : record.stage === "during"
                                              ? w("During Cooking")
                                              : w("After Cooking")}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.broken != null ? `${record.broken}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.rice != null ? `${record.rice}%` : "—"}
                                        </td>
                                        <td className="py-1 text-center">
                                          {record.moisture != null ? `${record.moisture}%` : "—"}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : null}
                      <div className="space-y-3 rounded-2xl border border-border bg-slate-50 p-4">
                        <Label>Unload Destination</Label>
                        <div className="flex flex-wrap gap-2">
                          {(
                            [
                              { key: "paddy", label: "Paddy silos" },
                              { key: "mill_paddy", label: "Mill paddy silos" },
                              { key: "godown_silo", label: "Godown silos" },
                              { key: "cooker", label: w("Cookers") },
                              { key: "godown", label: "Godown" },
                              { key: "rice", label: "Rice silos" },
                              { key: "final_rice", label: "Final rice silos" },
                            ] as const
                          ).map((category) => (
                            <Button
                              key={category.key}
                              type="button"
                              size="sm"
                              variant={
                                unloadDestinationCategory === category.key ? "secondary" : "outline"
                              }
                              onClick={() => setUnloadDestinationCategory(category.key)}
                            >
                              {category.label}
                            </Button>
                          ))}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {destinations
                            .filter(
                              (destination: any) =>
                                String(destination.id) !== String(unloadOperation?.cooker_id) &&
                                ((unloadDestinationCategory === "paddy" &&
                                  destination.type === "paddy_silo") ||
                                  (unloadDestinationCategory === "mill_paddy" &&
                                    destination.type === "mill_paddy_silo") ||
                                  (unloadDestinationCategory === "godown_silo" &&
                                    destination.type === "godown_silos") ||
                                  (unloadDestinationCategory === "cooker" &&
                                    destination.type === "cooker") ||
                                  (unloadDestinationCategory === "godown" &&
                                    destination.type === "godown_silos") ||
                                  (unloadDestinationCategory === "rice" &&
                                    destination.type === "rice_silo") ||
                                  (unloadDestinationCategory === "final_rice" &&
                                    destination.type === "final_rice_silo")),
                            )
                            .map((destination: any) =>
                              (() => {
                                // What the destination holds right now, from the movement record,
                                // so its card shows its own process and variety.
                                const destinationInventory =
                                  Number(destination.quantity || 0) > 0
                                    ? buildPaddyEntries(
                                        String(destination.id),
                                        batches,
                                        dryerUnloadEvents,
                                      )
                                    : [];
                                return (
                                  <StorageActivityCard
                                    key={destination.id}
                                    id={String(destination.id)}
                                    name={destination.name}
                                    type={placeTypeLabel(destination.type)}
                                    quantity={Number(destination.quantity || 0)}
                                    capacity={destination.capacity}
                                    processes={Array.from(
                                      new Set(
                                        destinationInventory
                                          .map((entry: any) => entry.processStage)
                                          .filter((value: string) => value && value !== "—"),
                                      ),
                                    )}
                                    varieties={Array.from(
                                      new Set(
                                        destinationInventory
                                          .map((entry: any) => entry.variety)
                                          .filter((value: string) => value && value !== "—"),
                                      ),
                                    )}
                                    inventory={destinationInventory}
                                    isSelected={allocations.some(
                                      (allocation) =>
                                        allocation.destination_silo_id === String(destination.id),
                                    )}
                                    onClick={() => {
                                      if (
                                        isStorageLocationHolding(
                                          destination.activity_status,
                                          destination.drying_status,
                                        )
                                      ) {
                                        const selectedDestinationId = String(destination.id);
                                        const alreadySelected = allocations.some(
                                          (allocation) =>
                                            allocation.destination_silo_id ===
                                            selectedDestinationId,
                                        );
                                        setDestinationId(selectedDestinationId);
                                        setAllocations((current) => {
                                          const existing = current.find(
                                            (allocation) =>
                                              allocation.destination_silo_id ===
                                              selectedDestinationId,
                                          );
                                          if (existing) {
                                            return current.filter(
                                              (allocation) =>
                                                allocation.destination_silo_id !==
                                                selectedDestinationId,
                                            );
                                          }
                                          return [
                                            ...current,
                                            {
                                              destination_silo_id: selectedDestinationId,
                                              quantity: String(unloadSourceTotal || 0),
                                            },
                                          ];
                                        });
                                        if (alreadySelected) setDestinationId("");
                                      }
                                    }}
                                    viewMode="graphics"
                                    siloGraphicType={
                                      destination.type === "godown_silos"
                                        ? "godown"
                                        : destination.type === "cooker" || destination.type === "boiler"
                                          ? destination.type
                                          : destination.type === "rice_silo"
                                            ? "rice_silo"
                                            : "paddy_silo"
                                    }
                                    graphicHeight="h-[170px]"
                                    graphicWidth="w-[100px]"
                                    activity={destination.activity_status}
                                    loading_qty_qtl={destination.loading_qty_qtl}
                                    loading_process={destination.loading_process}
                                    loading_variety={destination.loading_variety}
                                    loaded_at={destination.loaded_at}
                                    movement_source_name={selectedUnloadCooker?.name}
                                  />
                                );
                              })(),
                            )}
                        </div>
                        {allocations.length > 0 && (
                          <div className="space-y-3 rounded-2xl border border-border bg-white p-4">
                            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              Selected Unload Destinations
                            </div>
                            {allocations.map((allocation, index) => {
                              const destination = destinations.find(
                                (item: any) => String(item.id) === allocation.destination_silo_id,
                              );
                              return (
                                <div
                                  key={`${allocation.destination_silo_id}-${index}`}
                                  className="space-y-2 rounded-xl border border-border bg-slate-50 p-3"
                                >
                                  <div className="flex items-center justify-between text-sm font-medium">
                                    <span>
                                      {index + 1}. {destination?.name || "Destination"} (
                                      {placeTypeLabel(destination?.type) || "Storage"})
                                    </span>
                                    <span className="text-muted-foreground">
                                      Available{" "}
                                      {qtl(
                                        destination?.capacity == null
                                          ? 0
                                          : Math.max(
                                              0,
                                              Number(destination.capacity) -
                                                Number(destination.quantity || 0),
                                            ),
                                      )}
                                    </span>
                                  </div>
                                  <div className="text-sm text-muted-foreground">
                                    Allocated: {qtl(allocation.quantity)}
                                  </div>
                                  {(() => {
                                    const room =
                                      destination?.capacity == null
                                        ? null
                                        : Math.max(
                                            0,
                                            Number(destination.capacity) -
                                              Number(destination.quantity || 0),
                                          );
                                    const match = matchSourceQuantity({
                                      sourceTotal: unloadSourceTotal,
                                      otherDestinationsTotal: allocations.reduce(
                                        (sum, item, itemIndex) =>
                                          itemIndex === index ? sum : sum + Number(item.quantity || 0),
                                        0,
                                      ),
                                      room,
                                    });
                                    return (
                                      <QuickFillChips
                                        value={allocation.quantity}
                                        max={room}
                                        fills={[{ label: `⚡ Match Source: ${qtl(match)}`, value: match }]}
                                        onChange={(next) =>
                                          setAllocations((current) =>
                                            current.map((item, itemIndex) =>
                                              itemIndex === index
                                                ? { ...item, quantity: String(next) }
                                                : item,
                                            ),
                                          )
                                        }
                                      />
                                    );
                                  })()}
                                  <Input
                                    type="number"
                                    min="0"
                                    step="0.001"
                                    value={allocation.quantity}
                                    placeholder="Qty"
                                    onChange={(event) =>
                                      setAllocations((current) =>
                                        current.map((item, itemIndex) =>
                                          itemIndex === index
                                            ? { ...item, quantity: event.target.value }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                </div>
                              );
                            })}
                            <div className="border-t border-border pt-2 font-semibold">
                              Destination total:{" "}
                              {qtl(
                                allocations.reduce(
                                  (sum, allocation) => sum + Number(allocation.quantity || 0),
                                  0,
                                ),
                              )}
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-3 gap-3 rounded-md border border-border bg-slate-50 p-3 text-sm">
                          <div>
                            <div className="text-xs text-muted-foreground">Source total</div>
                            <div className="font-semibold">{qtl(unloadSourceTotal)}</div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Destination total</div>
                            <div className="font-semibold">{qtl(unloadDestinationTotal)}</div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Match</div>
                            <div
                              className={
                                unloadHasMatch
                                  ? "font-semibold text-green-600"
                                  : "font-semibold text-red-600"
                              }
                            >
                              {unloadHasMatch ? "✓" : "✕"}
                            </div>
                          </div>
                        </div>
                        <div className="grid gap-3 border-t border-border pt-3 text-xs sm:grid-cols-2">
                          <div>
                            <div className="font-medium text-slate-700">Source</div>
                            <div>Process: {sentenceCaseProcess(unloadMetadata.process) || "—"}</div>
                            <div>Variety: {unloadMetadata.variety || "—"}</div>
                          </div>
                          <div>
                            <div className="font-medium text-slate-700">Destination current</div>
                            <div>Process: {unloadDestinationProcesses || "Empty"}</div>
                            <div>Variety: {unloadDestinationVarieties || "Empty"}</div>
                          </div>
                        </div>
                        {!unloadMetadataMatches && (
                          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                            Source and destination process or variety do not match. You can continue
                            after confirming.
                          </div>
                        )}
                        {!unloadHasMatch && unloadDestinationTotal > unloadSourceTotal && (
                          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                            {w("Destination total cannot exceed the current Cooker quantity.")}
                          </div>
                        )}
                        <div className="flex gap-2">
                          {unloadOperation && unloadOperation.status !== "unloading" && (
                            <Button className="thumb-bar max-sm:w-full"
                              disabled={isStartingUnload || !unloadHasMatch}
                              onClick={() => {
                                if (!unloadMetadataMatches && !unloadMetadataConfirmed) {
                                  if (
                                    !window.confirm(
                                      "Source and destination process or variety do not match. Do you want to continue this unload?",
                                    )
                                  )
                                    return;
                                  setUnloadMetadataConfirmed(true);
                                  return;
                                }
                                void startUnload();
                              }}
                            >
                              {isStartingUnload ? "Saving…" : "START UNLOAD"}
                            </Button>
                          )}
                        </div>
                      </div>
                      {unloadHistory.length > 0 && (
                        <div className="rounded-md border border-border bg-slate-50 p-3 text-sm">
                          <div className="font-semibold uppercase tracking-wide text-muted-foreground">
                            {w("Cooker Transfer History")}
                          </div>
                          <div className="mt-2 space-y-1">
                            {unloadHistory.slice(0, 5).map((entry: any) => (
                              <div key={entry.id} className="flex justify-between gap-2">
                                <span>
                                  {entry.status === "completed" ? "Completed" : "Transfer Pending"}·
                                  CB-
                                  {entry.cooked_plant_batches?.batch_number || "—"}
                                </span>
                                <span>{qtl(entry.unload_quantity)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="grid gap-3 border-t border-border pt-3 text-xs sm:grid-cols-2">
                        <div>
                          <div className="font-medium text-slate-700">Source</div>
                          <div>Process: {sentenceCaseProcess(unloadMetadata.process)}</div>
                          <div>Variety: {unloadMetadata.variety || "—"}</div>
                        </div>
                        <div>
                          <div className="font-medium text-slate-700">Destination current</div>
                          <div>Process: {unloadDestinationProcesses || "—"}</div>
                          <div>Variety: {unloadDestinationVarieties || "—"}</div>
                        </div>
                      </div>
                    </div>
                  </Card>
                </TabsContent>
                <TabsContent value="active-unload" className="space-y-4">
                  <div>
                    <Label className="text-lg font-semibold">Active Batches</Label>
                    <div className="mt-3 space-y-4">
                      {pendingUnloadBatches.length === 0 ? (
                        <div className="text-sm text-muted-foreground">No active batches</div>
                      ) : (
                        pendingUnloadBatches.map((entry: any) => renderUnloadBatchCard(entry, false))
                      )}
                    </div>
                  </div>
                </TabsContent>
                <TabsContent value="transferred" className="space-y-4">
                  <div>
                    <Label className="text-lg font-semibold">TRANSFERRED BATCHES</Label>
                    <div className="mt-3 space-y-4">
                      {transferredUnloadBatches.length === 0 ? (
                        <div className="text-sm text-muted-foreground">No transferred batches</div>
                      ) : (
                        transferredUnloadBatches.map((entry: any) => renderUnloadBatchCard(entry, true))
                      )}
                    </div>
                  </div>
                </TabsContent>
              </Tabs>
            )}
          </div>
        </>
      )}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{w("Confirm Issue to Cooker")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <div>Source total: {qtl(issueSourceTotal)}</div>
            <div>Source: {selectedSourceSilos.map((silo: any) => silo.name).join(", ") || "—"}</div>
            <div>
              {w("Cooker")}: {cookers.find((item: any) => String(item.id) === cookerId)?.name || ""}
            </div>
            <div>Destination total: {qtl(issueDestinationTotal)}</div>
            <div>Process: {sentenceCaseProcess(selectedSourceBatches[0]?.process)}</div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button className="thumb-bar" onClick={() => void issue()}>Confirm Issue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CookerAnalysisDialog
        open={Boolean(analysisBatch)}
        onOpenChange={(open) => {
          if (!open) setAnalysisBatch(null);
        }}
        cookerBatch={analysisBatch}
        initialStage={
          analysisBatch && !analysisBatch.beforeOnly && !analysisBatch.plantBatchId ? "after" : "before"
        }
        isSaving={isSavingAnalysis}
        onSave={saveAnalysis}
      />
    </TabsShell>
    </CookerEquipmentContext.Provider>
  );
}

function TabsShell({ children }: { children: React.ReactNode }) {
  return <div className="space-y-4">{children}</div>;
}
