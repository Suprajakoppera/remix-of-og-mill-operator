import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StorageActivityCard } from "@/components/storage-activity-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { useLanguage } from "@/lib/language";
import { qtl, ton, fmtDate, sentenceCaseProcess } from "@/lib/format";
import { buildPaddyEntries, getDerivedQty } from "@/lib/inventory";
import { sortByKey, SortDirection } from "@/lib/table-utils";
import { DryingPanel } from "@/components/drying-panel";
import { Plus, Trash2 } from "lucide-react";
import { TableSortHeader } from "@/components/table-sort-header";

export const Route = createFileRoute("/_authenticated/production")({
  head: () => ({ meta: [{ title: "Issue to Production — Rice Mill Ops" }] }),
  component: Production,
});

type ProductionRow = { key: string; qty: string };

type PendingProductionLoad = {
  id: string;
  key: string;
  issueName: string;
  process: string;
  variety: string;
  lot: string;
  qty: number;
  primarySiloId: string;
  primarySiloName: string;
  primaryBattiId: string;
  primaryBattiName: string;
  alternateSiloId?: string;
  alternateSiloName?: string;
  alternateBattiId?: string;
  alternateBattiName?: string;
  createdAt: string;
};

const PENDING_LOADS_KEY = "production-pending-loads";

function normalizeProcess(value: any) {
  const raw = ((value || "raw rice") as string).trim().toLowerCase();
  switch (raw) {
    case "steam":
    case "steam rice":
    case "steam-rice":
      return "steam rice";
    case "half boiled":
    case "half-boiled":
    case "halfboiled":
      return "half boiled";
    case "double boiled":
    case "double-boiled":
    case "doubleboiled":
      return "double boiled";
    case "boiled":
      return "boiled";
    case "raw":
    case "raw rice":
    case "raw-rice":
    case "rawrice":
      return "raw rice";
    default:
      return "raw rice";
  }
}

function normalizeIssueName(value: any) {
  const raw = ((value || "INPUT BATCH") as string).trim().replace(/\s+/g, " ");
  return raw || "INPUT BATCH";
}

function makeIssueGroupKey(issueName: string, process: string) {
  return `${normalizeIssueName(issueName).toLowerCase()}||${normalizeProcess(process)}`;
}

function toTonFromQtl(value: number | string | null | undefined) {
  const v = Number(value ?? 0);
  return Number.isFinite(v) ? v : 0;
}

function toQtlFromTon(value: number | string | null | undefined) {
  const v = Number(value ?? 0);
  return Number.isFinite(v) ? v : 0;
}

function Production() {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const [runDate, setRunDate] = useState(new Date().toISOString().slice(0, 10));
  const [productionRows, setProductionRows] = useState<ProductionRow[]>([]);
  const [selectedInputBatchKey, setSelectedInputBatchKey] = useState("");
  const [selectedBatti, setSelectedBatti] = useState("");
  const [selectedPaddySilo, setSelectedPaddySilo] = useState("");
  const [selectedPaddySiloIds, setSelectedPaddySiloIds] = useState<string[]>([]);
  const [showAlternateAllocation, setShowAlternateAllocation] = useState(false);
  const [selectedAlternateBatti, setSelectedAlternateBatti] = useState("");
  const [selectedAlternatePaddySilo, setSelectedAlternatePaddySilo] = useState("");
  const [issuedDialogOpen, setIssuedDialogOpen] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [mismatchDialogOpen, setMismatchDialogOpen] = useState(false);
  const [editingIssuedId, setEditingIssuedId] = useState<string | null>(null);
  const [editIssuedQty, setEditIssuedQty] = useState("");
  const [editIssueName, setEditIssueName] = useState("");
  const [editLotNumber, setEditLotNumber] = useState("");
  const processOptions = [
    { value: "raw rice", label: "Raw Rice" },
    { value: "steam rice", label: "Steam" },
    { value: "boiled", label: "Boiled" },
    { value: "half boiled", label: "Half Boiled" },
    { value: "double boiled", label: "Double Boiled" },
  ];

  const [siloViewMode, setSiloViewMode] = useState<"graphics" | "boxes">("graphics");

  const renderPaddySiloCard = (s: any, isSelected: boolean, selectionOrder: number | null, onClick: () => void, isSelectable: boolean = true) => {
    const currentEntries = paddySiloInventoryById.get(String(s.id)) ?? [];
    const derivedQty = getDerivedQty(
      {
        id: String(s.id),
        type: "paddy_silo",
        quantity: Number(s.quantity || 0),
        activity_status: s.activity_status ?? null,
        loading_qty_qtl: s.loading_qty_qtl ?? null,
      },
      dryingEvents ?? [],
      [],
      [],
      [],
      [],
      issuedPaddy ?? [],
    );
    const emptySilo = Number(derivedQty || 0) <= 0;
    const siloProcesses = emptySilo
      ? []
      : (paddySiloProcessById.get(String(s.id)) ?? "")
          .split(/\s*,\s*/)
          .map((value) => value.trim())
          .filter(Boolean)
          .map(sentenceCaseProcess);
    const siloVarieties = emptySilo
      ? []
      : (paddySiloVarietyById.get(String(s.id)) ?? "")
          .split(/\s*,\s*/)
          .map((value) => value.trim())
          .filter(Boolean);
    return (
      <StorageActivityCard
        key={s.id}
        id={String(s.id)}
        name={s.name}
        type="Paddy Silo"
        quantity={derivedQty}
        capacity={s.capacity}
        processes={siloProcesses}
        varieties={siloVarieties}
        inventory={currentEntries.map((entry: any) => ({
          id: String(entry.id),
          quantity: Number(entry.quantity || 0),
          variety: entry.variety || "",
          processStage: entry.processStage || "",
          sourceLabel: entry.sourceLabel || "",
          lotNumber: entry.lotNumber || "",
          loadedAt: entry.loadedAt || null,
        }))}
        emptyMetadataLabel=""
        isSelected={isSelected}
        selectionOrder={selectionOrder}
        onClick={isSelectable ? onClick : undefined}
        activity={s.activity_status}
        loadedAtProp={s.loaded_at}
        viewMode={siloViewMode as "boxes" | "graphics"}
        siloGraphicType="paddy_silo"
        loading_qty_qtl={s.loading_qty_qtl}
        drying_qty={s.drying_qty}
        drying_status={s.drying_status}
        unloading_qty={s.unloading_qty}
        loading_started_at={s.loading_started_at}
        loaded_at={s.loaded_at}
        drying_started_at={s.drying_started_at}
        drying_completed_at={s.drying_completed_at}
        unloaded_at={null}
      />
    );
  };

  const [issuedSortKey, setIssuedSortKey] = useState<string | null>(null);
  const [issuedSortDirection, setIssuedSortDirection] = useState<SortDirection>(null);
  const [runSortKey, setRunSortKey] = useState<string | null>(null);
  const [runSortDirection, setRunSortDirection] = useState<SortDirection>(null);

  // Get all issued paddy for production (exclude auto-issued from Direct to Plant/Production)
  const { data: issuedPaddy } = useQuery({
    queryKey: ["paddy-issued"],
    queryFn: async () => {
      const { data } = await supabase
        .from("paddy_issued_for_production")
        .select(
          "*, process, paddy_batches(batch_number, owner_name, owner_type, variety, paddy_intakes(id, lot_number)), production_runs!paddy_issued_for_production_id(paddy_silo_id, paddy_used_qtl, created_at)",
        )
        .not("issue_name", "ilike", "MILL BATCH %")
        .eq("auto_issued", false)
        .order("issued_date", { ascending: false });
      return data ?? [];
    },
  });

  const { data: battis } = useQuery({
    queryKey: ["storage-battis"],
    queryFn: async () => (await supabase.from("storage_places").select("id, name").eq("type", "batti").order("name")).data ?? [],
  });

  const uniqueBattis = useMemo(() => {
    const seen = new Set<string>();
    return (battis ?? []).filter((b: any) => {
      const nameKey = (b.name || "").trim().toLowerCase();
      if (!nameKey || seen.has(nameKey)) return false;
      seen.add(nameKey);
      return true;
    });
  }, [battis]);

  const { data: paddySilos } = useQuery({
    queryKey: ["storage-paddy-silos"],
    queryFn: async () => {
      try {
        const res = await supabase
          .from("storage_places")
          .select(
            "id, name, quantity, capacity, activity_status, loading_started_at, loaded_at, loading_issue_id, loading_qty_qtl, loading_batti_id, loading_process, loading_variety, loading_started_by, loading_completed_by, drying_status, drying_qty, unloading_qty, drying_started_at, drying_completed_at",
          )
          .eq("type", "paddy_silo")
          .order("name");
        if (res.error) throw res.error;
        if (res.data && res.data.length) return res.data;
      } catch (err) {
        // fallthrough to fallback select
        // eslint-disable-next-line no-console
        console.debug("storage-paddy-silos detailed select failed:", err);
      }

      // Fallback: try a minimal select that is less likely to fail if new columns are missing
      try {
        const fb = await supabase.from("storage_places").select("id, name, quantity, capacity, type").eq("type", "paddy_silo").order("name");
        return fb.data ?? [];
      } catch (err) {
        // eslint-disable-next-line no-console
        console.debug("storage-paddy-silos fallback select failed:", err);
        return [];
      }
    },
  });

  const { data: loadingSilos } = useQuery({
    queryKey: ["paddy-silo-loading"],
    queryFn: async () => {
      try {
        const res = await supabase
          .from("storage_places")
          .select(
            "id, name, quantity, capacity, activity_status, loading_started_at, loaded_at, loading_issue_id, loading_qty_qtl, loading_batti_id, loading_process, loading_variety, drying_status, drying_qty, unloading_qty, drying_started_at, drying_completed_at",
          )
          .eq("type", "paddy_silo")
          .eq("activity_status", "loading")
          .not("loading_issue_id", "is", null)
          .order("loading_started_at", { ascending: false });
        if (res.error) throw res.error;
        if (res.data && res.data.length) return res.data;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.debug("paddy-silo-loading detailed select failed:", err);
      }

      try {
        const fb = await supabase.from("storage_places").select("id, name, quantity, capacity, type, activity_status, loading_issue_id").eq("type", "paddy_silo").eq("activity_status", "loading").not("loading_issue_id", "is", null).order("name");
        return fb.data ?? [];
      } catch (err) {
        // eslint-disable-next-line no-console
        console.debug("paddy-silo-loading fallback select failed:", err);
        return [];
      }
    },
  });

  // Fetch issue/batch details for any loading silos so UI can show batch number
  const { data: loadingIssues } = useQuery({
    queryKey: ["paddy-issued-loading-issues", loadingSilos?.map((s: any) => s.loading_issue_id).filter(Boolean)],
    queryFn: async () => {
      const ids = Array.from(new Set((loadingSilos ?? []).map((s: any) => s.loading_issue_id).filter(Boolean)));
      if (ids.length === 0) return [];
      const { data } = await supabase
        .from("paddy_issued_for_production")
        .select("id, issue_name, batch_id, issued_qty, issued_at, process, paddy_batches(batch_number, variety)")
        .in("id", ids as any[]);
      return data ?? [];
    },
    enabled: Boolean(loadingSilos && loadingSilos.length > 0),
  });

  const issueById = useMemo(() => {
    const map = new Map<string, any>();
    (loadingIssues ?? []).forEach((it: any) => map.set(String(it.id), it));
    return map;
  }, [loadingIssues]);

  const loadingByIssue = useMemo(() => {
    const map = new Map<string, any>();
    (loadingSilos ?? []).forEach((s: any) => {
      const id = String(s.loading_issue_id || "");
      const existing = map.get(id) ?? { issueId: s.loading_issue_id, allocations: [], totalQtyQtl: 0 };
      existing.allocations.push(s);
      existing.totalQtyQtl = Number(existing.totalQtyQtl || 0) + Number(s.loading_qty_qtl || 0);
      map.set(id, existing);
    });
    return Array.from(map.values()).map((g: any) => ({ ...g, issue: g.issueId ? issueById.get(String(g.issueId)) : null }));
  }, [loadingSilos, issueById]);

  const { data: dryingEvents } = useQuery({
    queryKey: ["production-drying-events"],
    queryFn: async () => {
      const { data } = await supabase
        .from("drying_events")
        .select("id, qty, status, dryer_id, paddy_silo_id, unload_silo_id, created_at, unloaded_at, issued_group_key, paddy_issued_for_production!drying_events_paddy_issued_for_production_id_fkey(issue_name, process, paddy_batches(batch_number, owner_name, owner_type, variety, paddy_intakes(lot_number)))")
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const uniquePaddySilos = useMemo(() => {
    const seen = new Set<string>();
    return (paddySilos ?? []).filter((s: any) => {
      const idKey = String(s.id ?? "").trim();
      if (!idKey || seen.has(idKey)) return false;
      seen.add(idKey);
      return true;
    });
  }, [paddySilos]);

  const paddySiloInventoryById = useMemo(() => {
    const results = new Map<string, any[]>();
    (uniquePaddySilos ?? []).forEach((silo: any) => {
      if (!silo?.id) return;
      const entries = buildPaddyEntries(String(silo.id), issuedPaddy ?? [], dryingEvents ?? []);
      results.set(String(silo.id), entries);
    });
    return results;
  }, [uniquePaddySilos, issuedPaddy, dryingEvents]);

  const paddySiloVarietyById = useMemo(() => {
    const results = new Map<string, string>();
    paddySiloInventoryById.forEach((entries, siloId) => {
      const values = Array.from(new Set(
        entries
          .map((entry: any) => String(entry.variety || "").trim())
          .filter((value: string) => value && value !== "—"),
      ));
      if (values.length) {
        results.set(siloId, values.join(", "));
      }
    });
    return results;
  }, [paddySiloInventoryById]);

  const paddySiloProcessById = useMemo(() => {
    const results = new Map<string, string>();
    paddySiloInventoryById.forEach((entries, siloId) => {
      const values = Array.from(new Set(
        entries
          .map((entry: any) => sentenceCaseProcess(entry.processStage))
          .filter(Boolean),
      ));
      if (values.length) {
        results.set(siloId, values.join(", "));
      }
    });
    return results;
  }, [paddySiloInventoryById]);

  const { data: runs } = useQuery({
    queryKey: ["recent-runs"],
    queryFn: async () => (await supabase.from("production_runs").select("*, paddy_batches(batch_number, owner_name, paddy_intakes(lot_number)), batti_id").order("created_at", { ascending: false }).limit(10)).data ?? [],
  });

  useEffect(() => {
    setSelectedAlternatePaddySilo("");
  }, [selectedPaddySilo]);

  useEffect(() => {
    if (selectedAlternateBatti === selectedBatti) {
      setSelectedAlternateBatti("");
    }
  }, [selectedAlternateBatti, selectedBatti]);

  const battiById = useMemo(() => new Map<string, string>((uniqueBattis ?? []).map((b: any) => [b.id, b.name])), [uniqueBattis]);
  const paddySiloById = useMemo(() => new Map<string, string>((uniquePaddySilos ?? []).map((s: any) => [s.id, s.name])), [uniquePaddySilos]);

  const selectedPaddySiloRow = useMemo(
    () => (uniquePaddySilos ?? []).find((s: any) => s.id === selectedPaddySilo) ?? null,
    [selectedPaddySilo, uniquePaddySilos],
  );

  const selectedPaddySiloVarieties = useMemo(() => {
    const raw = paddySiloVarietyById.get(String(selectedPaddySilo)) ?? "";
    return raw.split(",").map((value) => value.trim()).filter(Boolean);
  }, [paddySiloVarietyById, selectedPaddySilo]);

  const selectedPaddySiloProcesses = useMemo(() => {
    const raw = paddySiloProcessById.get(String(selectedPaddySilo)) ?? "";
    return raw.split(",").map((value) => value.trim()).filter(Boolean);
  }, [paddySiloProcessById, selectedPaddySilo]);

  const selectedAlternateBattiRow = useMemo(
    () => (uniqueBattis ?? []).find((b: any) => b.id === selectedAlternateBatti) ?? null,
    [selectedAlternateBatti, uniqueBattis],
  );

  const selectedAlternatePaddySiloRow = useMemo(
    () => (uniquePaddySilos ?? []).find((s: any) => s.id === selectedAlternatePaddySilo) ?? null,
    [selectedAlternatePaddySilo, uniquePaddySilos],
  );

  const selectedProductionRow = productionRows[0] ?? null;
  const totalIssueQty = useMemo(
    () => productionRows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0),
    [productionRows],
  );

  const getAvailableCapacity = (silo: any) => {
    if (!silo || silo.capacity == null) return null;
    const actualQty = Number(silo.quantity || 0);
    const pendingQty = String(silo.activity_status ?? "").trim().toLowerCase() === "loading"
      ? Number(silo.loading_qty_qtl || 0)
      : 0;
    return Math.max(0, Number(silo.capacity || 0) - actualQty - pendingQty);
  };

  const selectedPaddySiloAvailable = getAvailableCapacity(selectedPaddySiloRow);
  const selectedPaddySiloHasCapacity = selectedPaddySiloRow?.capacity != null;
  const selectedPaddySiloRows = useMemo(
    () => selectedPaddySiloIds
      .map((id) => (uniquePaddySilos ?? []).find((s: any) => String(s.id) === String(id)))
      .filter(Boolean),
    [selectedPaddySiloIds, uniquePaddySilos],
  );
  const selectedPaddySiloAllocationPlan = useMemo(() => {
    let remainingTon = Number(totalIssueQty || 0);
    const plan: Array<{ id: string; name: string; requestedTon: number; availableTon: number }> = [];

    selectedPaddySiloIds.forEach((id) => {
      const row = (uniquePaddySilos ?? []).find((s: any) => String(s.id) === String(id));
      if (!row) return;
      const pendingQty = String(row.activity_status ?? "").trim().toLowerCase() === "loading" ? Number(row.loading_qty_qtl || 0) : 0;
      const availableTon = Math.max(0, Number(row.capacity ?? 0) - Number(row.quantity ?? 0) - pendingQty);
      const requestedTon = Math.min(remainingTon, availableTon);
      if (requestedTon > 0) {
        plan.push({ id: String(row.id), name: String(row.name || "Silo"), requestedTon, availableTon });
      }
      remainingTon = Math.max(0, remainingTon - requestedTon);
      if (remainingTon <= 0) return;
    });

    return plan;
  }, [selectedPaddySiloIds, totalIssueQty, uniquePaddySilos]);
  const totalSelectedPaddySiloAvailable = useMemo(
    () => selectedPaddySiloRows.reduce((sum, row: any) => {
      const pendingQty = String(row.activity_status ?? "").trim().toLowerCase() === "loading" ? Number(row.loading_qty_qtl || 0) : 0;
      return sum + Math.max(0, Number(row.capacity ?? 0) - Number(row.quantity ?? 0) - pendingQty);
    }, 0),
    [selectedPaddySiloRows],
  );
  const selectedAlternatePaddySiloAvailable = getAvailableCapacity(selectedAlternatePaddySiloRow);
  const selectedAlternatePaddySiloHasCapacity = selectedAlternatePaddySiloRow?.capacity != null;
  const needsAlternatePaddySilo = selectedPaddySiloHasCapacity && selectedPaddySiloAvailable != null && totalIssueQty > selectedPaddySiloAvailable;

  // Filter issued paddy with remaining quantity
  const getIssuedLot = (ip: any) => {
    const intakeList = Array.isArray(ip?.paddy_batches?.paddy_intakes)
      ? ip.paddy_batches.paddy_intakes
      : ip?.paddy_batches?.paddy_intakes
        ? [ip.paddy_batches.paddy_intakes]
        : [];
    const matchingIntake = intakeList.find((item: any) => (item?.lot_number || "").trim());
    return (matchingIntake?.lot_number || "").trim();
  };

  const selectableIssued = useMemo(() => {
    return (issuedPaddy ?? []).filter((ip: any) => {
      const remaining = Number(ip.issued_qty || 0) - Number(ip.used_qty || 0);
      return remaining > 0;
    });
  }, [issuedPaddy]);

  const displayedIssuedItems = useMemo(() => {
    const groups = new Map<string, any>();
    (selectableIssued ?? []).forEach((ip: any) => {
      const process = normalizeProcess(ip.process);
      const issueName = normalizeIssueName(ip.issue_name);
      const key = makeIssueGroupKey(issueName, process);
      const existing = groups.get(key) ?? {
        key,
        issueName,
        process,
        lot: "",
        variety: "",
        remaining: 0,
        items: [] as any[],
      };
      const lot = getIssuedLot(ip);
      if (lot && lot !== "—") {
        existing.lot = existing.lot
          ? Array.from(new Set([...existing.lot.split(", "), lot])).join(", ")
          : lot;
      }
      const variety = (ip.paddy_batches?.variety || "").toString().trim();
      if (variety) {
        existing.variety = existing.variety
          ? Array.from(new Set([...existing.variety.split(", "), variety])).join(", ")
          : variety;
      }
      existing.remaining += Number(ip.issued_qty || 0) - Number(ip.used_qty || 0);
      existing.items.push(ip);
      groups.set(key, existing);
    });
    return Array.from(groups.values());
  }, [selectableIssued]);

  const issuedRowsWithLot = useMemo(() => (issuedPaddy ?? []).map((ip: any) => ({
    ...ip,
    lot: getIssuedLot(ip),
    remaining: Number(ip.issued_qty || 0) - Number(ip.used_qty || 0),
  })), [issuedPaddy]);
  const sortedIssuedRows = useMemo(() => sortByKey(issuedRowsWithLot, { key: issuedSortKey, direction: issuedSortDirection }), [issuedRowsWithLot, issuedSortKey, issuedSortDirection]);
  const editingIssue = issuedRowsWithLot.find((ip: any) => ip.id === editingIssuedId) ?? null;
  const runsWithLot = useMemo(() => (runs ?? []).map((r: any) => ({ ...r, lot: (r as any).paddy_batches?.paddy_intakes?.[0]?.lot_number || "" })), [runs]);
  const sortedRuns = useMemo(() => sortByKey(runsWithLot, { key: runSortKey, direction: runSortDirection }), [runsWithLot, runSortKey, runSortDirection]);

  const toggleSort = (key: string, currentKey: string | null, currentDirection: SortDirection, setKey: (value: string | null) => void, setDirection: (value: SortDirection) => void) => {
    if (currentKey === key) {
      if (currentDirection === "asc") {
        setDirection("desc");
      } else if (currentDirection === "desc") {
        setDirection(null);
        setKey(null);
      } else {
        setDirection("asc");
        setKey(key);
      }
    } else {
      setKey(key);
      setDirection("asc");
    }
  };

  const recordProduction = useMutation({
    mutationFn: async () => {
      const selectedIssueContext = displayedIssuedItems.find((it: any) => it.key === productionRows[0]?.key) ?? null;
      const selectedIssueId = selectedIssueContext?.items?.[0]?.id ?? null;
      const selectedIssueProcess = selectedIssueContext?.process ?? null;
      const selectedIssueVariety = selectedIssueContext?.variety ?? null;

      const validRows = productionRows.filter(r => r.key && r.qty);
      if (validRows.length === 0) throw new Error(t("Select at least one batch with quantity"));

      if (!battis || battis.length === 0) throw new Error(t("No Batti locations available. Create a Batti under Storage first."));
      if (!selectedBatti) throw new Error(t("Select a shared Batti location for the production run"));
      if (!paddySilos || paddySilos.length === 0) throw new Error(t("No Paddy Silo locations available. Create a Paddy Silo under Storage first."));
      if (!selectedPaddySiloIds.length) throw new Error(t("Select one or more paddy silos for the production run"));
      if (selectedPaddySiloRows.some((row: any) => row.capacity == null)) {
        throw new Error(t("Selected paddy silo capacity is not set. Configure silo capacity in Storage before issuing."));
      }
      if (totalIssueQty > totalSelectedPaddySiloAvailable) {
        throw new Error(t("Selected silos cannot hold the requested quantity. Choose additional silos or reduce the issue qty."));
      }

      // Validate all rows first
      if (validRows.length !== 1) throw new Error(t("Select exactly one input batch to issue."));
      const totalIssueQtyTon = validRows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
      const totalIssueQtyQtl = toQtlFromTon(totalIssueQtyTon);
      for (const row of validRows) {
        const qtyTon = Number(row.qty) || 0;
        if (!qtyTon || qtyTon <= 0) throw new Error(t("All quantities must be positive"));
        const group = displayedIssuedItems.find((item: any) => item.key === row.key);
        if (!group) throw new Error(t("Input batch not found"));
        if (qtyTon > toTonFromQtl(group.remaining)) throw new Error(t("Cannot use more than {quantity} ton remaining", { quantity: ton(group.remaining) }));
      }

      // Process each row while respecting the selected silo fill order.
      const plannedPaddySiloAllocations = selectedPaddySiloAllocationPlan.map((allocation) => ({
        ...allocation,
        qtyQtl: toQtlFromTon(allocation.requestedTon),
      }));

      for (const row of validRows) {
        const qtyTon = Number(row.qty) || 0;
        const qtyQtl = toQtlFromTon(qtyTon);
        const group = displayedIssuedItems.find((item: any) => item.key === row.key);
        if (!group) throw new Error(t("Input batch not found"));
        if (qtyTon > toTonFromQtl(group.remaining)) throw new Error(t("Cannot use more than {quantity} ton remaining", { quantity: ton(group.remaining) }));

        let remainingQtyQtl = qtyQtl;
        let remainingSiloPlan = plannedPaddySiloAllocations.map((allocation) => ({ ...allocation }));

        for (const issued of group.items) {
          if (remainingQtyQtl <= 0) break;
          const issuedRemaining = Number(issued.issued_qty || 0) - Number(issued.used_qty || 0);
          if (issuedRemaining <= 0) continue;

          while (remainingQtyQtl > 0 && remainingSiloPlan.length > 0) {
            const allocation = remainingSiloPlan[0];
            const allocationQtyQtl = Math.min(remainingQtyQtl, Math.min(issuedRemaining, allocation.qtyQtl));
            if (allocationQtyQtl <= 0) {
              remainingSiloPlan.shift();
              continue;
            }

            const { error } = await supabase.from("production_runs").insert({
              run_date: runDate,
              batch_id: issued.batch_id,
              paddy_issued_for_production_id: issued.id,
              paddy_silo_id: allocation.id,
              batti_id: selectedBatti,
              process: issued.process || selectedProductionProcess || "raw rice",
              paddy_used_qtl: allocationQtyQtl,
              rice_qtl: 0,
              bran_qtl: 0,
              broken_rice_qtl: 0,
              husk_qtl: 0,
              notes: null,
            });

            if (error) throw error;

            remainingQtyQtl -= allocationQtyQtl;
            allocation.qtyQtl = Math.max(0, allocation.qtyQtl - allocationQtyQtl);
            if (allocation.qtyQtl <= 0) {
              remainingSiloPlan.shift();
            }
          }
        }

        if (remainingQtyQtl > 0) {
          throw new Error(t("Unable to allocate the requested quantity across the selected paddy silos in fill order"));
        }
      }

      // NOTE: Do NOT update the physical silo `quantity` here. The correct flow is:
      // 1) Create production_runs entries
      // 2) Mark selected silos as LOADING and record loading_started_at via RPC
      // 3) Only when the operator clicks COMPLETE should the silo `quantity` be increased.

      return {
        issueId: selectedIssueId,
        processVal: selectedIssueProcess,
        varietyVal: selectedIssueVariety,
        allocations: plannedPaddySiloAllocations,
      };
    },
    onSuccess: (context: any) => {
      toast.success(t("Paddy usage recorded"));
      qc.invalidateQueries({ queryKey: ["paddy-issued"] });
      qc.invalidateQueries({ queryKey: ["recent-runs"] });
      qc.invalidateQueries({ queryKey: ["storage-paddy-silos"] });
      qc.invalidateQueries({ queryKey: ["storage-paddy-silo-varieties"] });
      qc.invalidateQueries({ queryKey: ["storage-paddy-silos-issue"] });
      qc.invalidateQueries({ queryKey: ["storage-places"] });
      qc.invalidateQueries({ queryKey: ["storage-places-mill"] });
      qc.invalidateQueries({ queryKey: ["silos-storage-places"] });
      setProductionRows([]);
      setSelectedBatti("");
      // Persist silo activity: mark selected silos as LOADING in the order they are filled.
      (async () => {
        try {
          const issueId = context?.issueId ?? null;
          const processVal = context?.processVal ?? null;
          const varietyVal = context?.varietyVal ?? null;

          for (const allocation of context?.allocations ?? []) {
            if (!allocation.id || allocation.qtyQtl <= 0) continue;

            const updatePayload = {
              activity_status: "loading",
              loading_started_at: new Date().toISOString(),
              loading_issue_id: issueId,
              loading_qty_qtl: allocation.qtyQtl,
              loading_batti_id: selectedBatti || null,
              loading_process: processVal || null,
              loading_variety: varietyVal || null,
            };

            try {
              const { error: directError } = await supabase.from("storage_places").update(updatePayload).eq("id", allocation.id);
              if (directError) throw directError;
            } catch (directErr) {
              console.debug("storage_places direct loading update failed for selected silo:", directErr);
            }

            try {
              await supabase.rpc("record_silo_loading_start", {
                silo_id: allocation.id,
                issue_id: issueId,
                qty_qtl: allocation.qtyQtl,
                batti_id: selectedBatti || null,
                process_text: processVal || null,
                variety_text: varietyVal || null,
              });
            } catch (err) {
              console.debug("record_silo_loading_start failed for selected silo:", err);
            }
          }

          qc.invalidateQueries({ queryKey: ["paddy-silo-loading"] });
          qc.invalidateQueries({ queryKey: ["storage-paddy-silos"] });
          qc.invalidateQueries({ queryKey: ["paddy-issued-loading-issues", loadingSilos?.map((ss: any) => ss.loading_issue_id).filter(Boolean)] });
          qc.invalidateQueries({ refetchType: "all" });
        } catch (err) {
          console.debug("Failed to persist silo loading activity:", err);
        }
      })();

      setSelectedPaddySiloIds([]);
      setSelectedPaddySilo("");
      setSelectedAlternatePaddySilo("");
    },
  });

  const togglePaddySiloSelection = (siloId: string) => {
    const silo = (uniquePaddySilos ?? []).find((item: any) => String(item.id) === String(siloId));
    const activityStatus = String(silo?.activity_status ?? "").trim().toLowerCase();
    if (["loading", "unloading"].includes(activityStatus)) {
      return;
    }

    setSelectedPaddySiloIds((current) => {
      const normalized = String(siloId);
      const exists = current.includes(normalized);
      const next = exists
        ? current.filter((id) => id !== normalized)
        : [...current, normalized];
      setSelectedPaddySilo(next[0] ?? "");
      return next;
    });
  };

  const selectedProductionKey = productionRows[0]?.key || null;
  const selectedProductionQty = productionRows[0]?.qty || "";
  const selectedProductionGroup = useMemo(
    () => displayedIssuedItems.find((item: any) => item.key === selectedProductionKey) ?? null,
    [displayedIssuedItems, selectedProductionKey],
  );

  const selectedProductionProcess = selectedProductionGroup?.process ? sentenceCaseProcess(selectedProductionGroup.process).trim() : "";
  const selectedProductionVariety = selectedProductionGroup?.variety?.trim() ?? "";

  const selectedAlternatePaddySiloVarieties = useMemo(() => {
    const raw = paddySiloVarietyById.get(String(selectedAlternatePaddySilo)) ?? "";
    return raw.split(",").map((value) => value.trim()).filter(Boolean);
  }, [paddySiloVarietyById, selectedAlternatePaddySilo]);

  const selectedAlternatePaddySiloProcesses = useMemo(() => {
    const raw = paddySiloProcessById.get(String(selectedAlternatePaddySilo)) ?? "";
    return raw.split(",").map((value) => value.trim()).filter(Boolean);
  }, [paddySiloProcessById, selectedAlternatePaddySilo]);

  const primarySiloHasHoldingBatch = Number(selectedPaddySiloRow?.quantity || 0) > 0;
  const alternateSiloHasHoldingBatch = Number(selectedAlternatePaddySiloRow?.quantity || 0) > 0;

  const primaryVarietyMismatch = Boolean(
    primarySiloHasHoldingBatch &&
    selectedProductionVariety &&
    selectedPaddySiloVarieties.length > 0 &&
    !selectedPaddySiloVarieties.includes(selectedProductionVariety),
  );
  const primaryProcessMismatch = Boolean(
    primarySiloHasHoldingBatch &&
    selectedProductionProcess &&
    selectedPaddySiloProcesses.length > 0 &&
    !selectedPaddySiloProcesses.includes(selectedProductionProcess),
  );
  const primarySiloMismatch = primaryVarietyMismatch || primaryProcessMismatch;

  const alternateVarietyMismatch = Boolean(
    alternateSiloHasHoldingBatch &&
    selectedAlternatePaddySilo &&
    selectedProductionVariety &&
    selectedAlternatePaddySiloVarieties.length > 0 &&
    !selectedAlternatePaddySiloVarieties.includes(selectedProductionVariety),
  );
  const alternateProcessMismatch = Boolean(
    alternateSiloHasHoldingBatch &&
    selectedAlternatePaddySilo &&
    selectedProductionProcess &&
    selectedAlternatePaddySiloProcesses.length > 0 &&
    !selectedAlternatePaddySiloProcesses.includes(selectedProductionProcess),
  );
  const alternateSiloMismatch = alternateVarietyMismatch || alternateProcessMismatch;

  const hasSiloMismatch = primarySiloMismatch || alternateSiloMismatch;
  const hasValidProductionRows = productionRows.some((row) => Boolean(row.key && row.qty));
  const isProductionDisabled = recordProduction.isPending || !selectedBatti || !selectedPaddySiloIds.length || !hasValidProductionRows;

  const updateIssuedBatch = useMutation({
    mutationFn: async ({ issue, newQty, newName, newLot }: { issue: any; newQty: number; newName: string; newLot: string }) => {
      if (!Number.isFinite(newQty) || newQty <= 0) throw new Error(t("Issued quantity must be a positive number"));
      if (Number(issue.used_qty || 0) > 0) throw new Error(t("Cannot edit an issued batch after production has started"));

      const oldIssuedQty = Number(issue.issued_qty || 0);
      if (newQty !== oldIssuedQty) {
        const batchResult = await supabase.from("paddy_batches").select("id, remaining_qtl, status").eq("id", issue.batch_id).maybeSingle();
        if (batchResult.error) throw batchResult.error;
        const batch = batchResult.data;
        if (!batch) throw new Error(t("Source batch not found"));

        const currentRemaining = Number(batch.remaining_qtl || 0);
        const newRemaining = currentRemaining + oldIssuedQty - newQty;
        if (newRemaining < 0) throw new Error(t("Issued quantity cannot exceed available batch quantity"));

        const updateBatchPayload: any = { remaining_qtl: newRemaining };
        if (batch.status === "in_production" && newRemaining > 0) {
          updateBatchPayload.status = "available";
        }

        const { error: updateBatchError } = await supabase.from("paddy_batches").update(updateBatchPayload).eq("id", batch.id);
        if (updateBatchError) throw updateBatchError;
      }

      const updatePayload: any = {
        issued_qty: newQty,
        issue_name: newName,
        issued_at: new Date().toISOString(),
      };

      const { error: updateIssuedError } = await supabase.from("paddy_issued_for_production").update(updatePayload).eq("id", issue.id);
      if (updateIssuedError) throw updateIssuedError;

      const intakeRecords = Array.isArray(issue.paddy_batches?.paddy_intakes)
        ? issue.paddy_batches.paddy_intakes
        : issue.paddy_batches?.paddy_intakes
          ? [issue.paddy_batches.paddy_intakes]
          : [];
      const targetIntake = intakeRecords[0];
      if (targetIntake && targetIntake.id) {
        const { error: updateLotError } = await supabase.from("paddy_intakes").update({
          lot_number: (newLot || "").trim() || null,
        }).eq("id", targetIntake.id);
        if (updateLotError) throw updateLotError;
      }
    },
    onSuccess: () => {
      toast.success(t("Issued batch updated"));
      qc.invalidateQueries({ queryKey: ["paddy-issued"] });
      setEditingIssuedId(null);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const deleteIssuedBatch = useMutation({
    mutationFn: async (issue: any) => {
      if (Number(issue.used_qty || 0) > 0) throw new Error(t("Cannot delete an issued batch after production has started"));

      const batchResult = await supabase.from("paddy_batches").select("id, remaining_qtl, status").eq("id", issue.batch_id).maybeSingle();
      if (batchResult.error) throw batchResult.error;
      const batch = batchResult.data;
      if (!batch) throw new Error(t("Source batch not found"));

      const currentRemaining = Number(batch.remaining_qtl || 0);
      const newRemaining = currentRemaining + Number(issue.issued_qty || 0);
      const updateBatchPayload: any = { remaining_qtl: newRemaining };
      if (batch.status === "in_production" && newRemaining > 0) {
        updateBatchPayload.status = "available";
      }

      const { error: updateBatchError } = await supabase.from("paddy_batches").update(updateBatchPayload).eq("id", batch.id);
      if (updateBatchError) throw updateBatchError;

      const { error: deleteError } = await supabase.from("paddy_issued_for_production").delete().eq("id", issue.id);
      if (deleteError) throw deleteError;
    },
    onSuccess: () => {
      toast.success(t("Issued batch deleted"));
      qc.invalidateQueries({ queryKey: ["paddy-issued"] });
      setEditingIssuedId(null);
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title={t("Issue to Production")}
        description={t("Issue selected paddy batches to the production manager.")}
        actions={
          <Button onClick={() => setIssuedDialogOpen(true)}>
            {t("Issued Batches")}</Button>
        }
      />
      <Dialog open={issuedDialogOpen} onOpenChange={setIssuedDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Issued Batches")}</DialogTitle>
          </DialogHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Batch Number")}</TableHead>
                <TableHead>{t("Owner")}</TableHead>
                <TableHead>{t("Process")}</TableHead>
                <TableHead>{t("Variety")}</TableHead>
                <TableHead>{t("Lot")}</TableHead>
                <TableHead className="text-right">{t("Issued (ton)")}</TableHead>
                <TableHead className="text-right">{t("Used (ton)")}</TableHead>
                <TableHead className="text-right">{t("Remaining (ton)")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedIssuedRows.map((ip: any) => {
                const remaining = Number(ip.issued_qty || 0) - Number(ip.used_qty || 0);
                const issuedBatchLabel = ip.issue_name || ip.paddy_batches?.batch_number || "—";
                return (
                  <TableRow key={ip.id}>
                    <TableCell className="font-mono text-sm">{issuedBatchLabel}</TableCell>
                    <TableCell className="text-sm">{ip.paddy_batches?.owner_name}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="bg-primary/10 text-primary-foreground border-primary/20">{sentenceCaseProcess(normalizeProcess(ip.process))}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="bg-emerald/10 text-emerald-900 border-emerald-200">{ip.paddy_batches?.variety || "Unknown"}</Badge>
                    </TableCell>
                    <TableCell className="text-sm font-mono">{getIssuedLot(ip) || "—"}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{qtl(ip.issued_qty || 0)}</TableCell>
                    <TableCell className="text-right font-mono text-sm">{qtl(ip.used_qty || 0)}</TableCell>
                    <TableCell className={`text-right font-mono text-sm ${remaining > 0 ? "text-green-600" : "text-gray-400"}`}>{qtl(remaining)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIssuedDialogOpen(false)}>{t("Close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="mb-6"><DryingPanel /></div>
          <Card className="p-6 mb-6">
        <h2 className="font-semibold text-lg mb-4">{t("Issue to Production")}</h2>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!isProductionDisabled) {
            setConfirmDialogOpen(true);
          }
        }} className="space-y-4">
          <div>
            <Label>{t("Run Date")}</Label>
            <Input type="date" value={runDate} onChange={(e) => setRunDate(e.target.value)} className="mt-1" />
          </div>

              <div className="space-y-3">
              <div className="rounded-md border p-2 space-y-2">
                {displayedIssuedItems.length === 0 ? (
                  <div className="text-sm text-muted-foreground">
                    {t("No issued batches available.")}</div>
                ) : (
                  <div className="space-y-4">
                    {displayedIssuedItems.map((group: any) => {
                      const remaining = group.remaining;
                      const existingRow = productionRows.find((row) => row.key === group.key);
                      const hasSelection = Boolean(selectedProductionKey);
                      const isSelected = group.key === selectedProductionKey;
                      return (
                        <div key={group.key} className="rounded-md border p-4">
                          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                            <div>
                              <div className="font-medium text-sm">
                                {group.issueName}
                                {group.lot ? <span className="text-xs font-normal text-muted-foreground"> {' '}{t("· Lot")}{' '}{group.lot}</span> : null}
                              </div>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <Badge variant="secondary" className="bg-sky-100 text-sky-900 border-sky-200 ring-1 ring-sky-100">{t("Process:")}{' '}{group.process ? sentenceCaseProcess(group.process) : "—"}</Badge>
                                <Badge variant="secondary" className="bg-emerald-100 text-emerald-900 border-emerald-200 ring-1 ring-emerald-100">{t("Variety:")}{' '}{group.variety || "Unknown"}</Badge>
                              </div>
                              <div className="mt-3 text-sm text-muted-foreground">{t("Remaining issued quantity:")}{' '}{ton(remaining)}</div>
                            </div>
                            <div className="w-full max-w-xs">
                              <Label>{t("Quantity to issue (ton)")}</Label>
                              <Input
                                type="number"
                                step="0.001"
                                value={existingRow?.qty ?? ""}
                                disabled={Boolean(selectedProductionKey && selectedProductionKey !== group.key)}
                                onFocus={() => {
                                  setSelectedInputBatchKey(group.key);
                                  setProductionRows([{ key: group.key, qty: existingRow?.qty ?? "" }]);
                                }}
                                onChange={(e) => {
                                  const qty = e.target.value;
                                  setSelectedInputBatchKey(group.key);
                                  setProductionRows([{ key: group.key, qty }]);
                                }}
                                max={toTonFromQtl(remaining)}
                                placeholder={selectedProductionKey && selectedProductionKey !== group.key ? "Select this batch to change qty" : undefined}
                                className="h-9 text-sm"
                              />
                              {selectedProductionKey !== group.key ? (
                                <Button type="button" variant="outline" size="sm" onClick={() => {
                                  setSelectedInputBatchKey(group.key);
                                  setProductionRows([{ key: group.key, qty: existingRow?.qty ?? "" }]);
                                }} className="mt-2">
                                  {t("Select this batch")}</Button>
                              ) : (
                                <div className="mt-2 text-xs text-sky-700">{t("Selected input batch")}</div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-1">
                <div className="space-y-2">
                  <Label>{t("Process and storage options")}</Label>
                  <div className="text-sm text-muted-foreground">{t("Choose the shared Batti and select paddy silos in fill order.")}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-sm font-medium">{t("View:")}</div>
                  <Button type="button" size="sm" variant={siloViewMode === "graphics" ? "secondary" : "outline"} onClick={() => setSiloViewMode("graphics")}>{t("Graphics")}</Button>
                  <Button type="button" size="sm" variant={siloViewMode === "boxes" ? "secondary" : "outline"} onClick={() => setSiloViewMode("boxes")}>{t("Boxes")}</Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label>{t("Selected Paddy Silos (fill order)")}</Label>
                {(uniquePaddySilos ?? []).length > 0 ? (
                  <div className="grid gap-1 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                    {uniquePaddySilos?.map((s: any) => {
                      const isSelected = selectedPaddySiloIds.includes(String(s.id));
                      const selectionOrder = isSelected ? selectedPaddySiloIds.indexOf(String(s.id)) + 1 : null;
                      const isSelectable = !["loading", "unloading"].includes(String(s.activity_status ?? "").trim().toLowerCase());
                      return renderPaddySiloCard(s, isSelected, selectionOrder, () => togglePaddySiloSelection(String(s.id)), isSelectable);
                    })}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">{t("No paddy silos available")}</div>
                )}
                {selectedPaddySiloIds.length > 0 ? (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <div className="font-medium text-slate-700">{t("Fill order:")}</div>
                    <div className="flex flex-wrap gap-2">
                      {selectedPaddySiloIds.map((id, index) => {
                        const row = (uniquePaddySilos ?? []).find((s: any) => String(s.id) === String(id));
                        const allocation = selectedPaddySiloAllocationPlan.find((item) => item.id === String(id));
                        const fillLabel = allocation ? ` ${ton(allocation.requestedTon)}` : "";
                        return (
                          <Badge key={id} variant="secondary" className="bg-sky-100 text-sky-900 border-sky-200">
                            {index + 1}. {row?.name || "Silo"} {' '}{t("- will be filled with:")}{' '}{allocation ? ton(allocation.requestedTon) : "0 ton"}
                          </Badge>
                        );
                      })}
                    </div>
                    <div>
                      {selectedPaddySiloAllocationPlan.length > 0 ? (
                        <span>
                          {t("Planned allocation:")}{' '}{selectedPaddySiloAllocationPlan.map((item) => `${item.name} ${ton(item.requestedTon)}`).join(" • ")}
                        </span>
                      ) : (
                        <span>{t("No allocation yet")}</span>
                      )}
                    </div>
                  </div>
                ) : null}
                {selectedPaddySiloRow ? (
                  <div className="text-xs text-muted-foreground">
                    {selectedPaddySiloHasCapacity ? (
                      <>{t("Available capacity:")}{' '}{qtl(selectedPaddySiloAvailable ?? 0)}</>
                    ) : (
                      <><span className="font-semibold">{t("Capacity not set.")}</span> {' '}{t("Configure this silo in Storage before issuing.")}</>
                    )}
                  </div>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label>{t("Primary Batti")}</Label>
                {(uniqueBattis ?? []).length > 0 ? (
                  <div className="grid gap-1 grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
                    {uniqueBattis?.map((b: any) => {
                      const isSelected = String(b.id) === String(selectedBatti);

                      return (
                        <Card
                          key={b.id}
                          className={`p-0.5 cursor-pointer transition hover:shadow-lg ${isSelected ? "border border-primary bg-primary/10" : "border border-border bg-white"}`}
                          onClick={() => setSelectedBatti(b.id)}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <div>
                              <div className="text-xs font-semibold leading-tight">{b.name}</div>
                              <div className="text-[10px] text-muted-foreground">{t("Batti")}</div>
                            </div>
                            <div className="text-[10px] text-muted-foreground">{isSelected ? "Selected" : ""}</div>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">{t("No battis available")}</div>
                )}
              </div>
            </div>

          <Button type="submit" size="lg" className="w-full" disabled={isProductionDisabled}>
            {recordProduction.isPending ? "Issuing..." : "Issue to Production"}
          </Button>
        </form>
      </Card>

      <Dialog open={confirmDialogOpen} onOpenChange={setConfirmDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Confirm production issue")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">{t("Run date")}</div>
              <div className="mt-1 font-semibold">{runDate}</div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">{t("Input batch")}</div>
              <div className="mt-1 font-semibold">{selectedProductionGroup?.issueName || selectedProductionGroup?.lot || "—"}</div>
              {selectedProductionGroup?.lot ? <div className="text-muted-foreground">{t("Lot")}{' '}{selectedProductionGroup.lot}</div> : null}
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {selectedProductionGroup?.process ? (
                  <div className="rounded-2xl border border-border bg-slate-50 px-2 py-1 text-[10px] leading-snug">
                    <div className="uppercase tracking-wide text-muted-foreground">{t("Process")}</div>
                    <div className="mt-1 font-medium text-[11px]">{sentenceCaseProcess(selectedProductionGroup.process)}</div>
                  </div>
                ) : null}
                {selectedProductionGroup?.variety ? (
                  <div className="rounded-2xl border border-border bg-slate-50 px-2 py-1 text-[10px] leading-snug">
                    <div className="uppercase tracking-wide text-muted-foreground">{t("Variety")}</div>
                    <div className="mt-1 font-medium text-[11px]">{selectedProductionGroup.variety}</div>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-2xl border border-border bg-slate-50 px-2 py-2 text-[10px] leading-snug">
                <div className="uppercase tracking-wide text-muted-foreground">{t("Quantity to issue")}</div>
                <div className="mt-1 font-semibold text-[12px]">{ton(toQtlFromTon(Number(selectedProductionQty) || 0))}</div>
              </div>
              <div className="rounded-2xl border border-border bg-slate-50 p-2 space-y-2 text-[10px] leading-snug">
                <div>
                  <div className="uppercase tracking-wide text-muted-foreground">{t("Primary allocation")}</div>
                  <div className="mt-1 font-semibold text-[12px]">
                    {paddySiloById.get(selectedPaddySilo) || "—"}
                    {selectedPaddySiloAllocationPlan[0] ? ` - will be filled with: ${ton(selectedPaddySiloAllocationPlan[0].requestedTon)}` : ""}
                  </div>
                  <div className="text-muted-foreground text-[10px]">{t("Batti:")}{' '}{battiById.get(selectedBatti) || "—"}</div>
                </div>
                <div className="grid gap-2 sm:grid-cols-1 lg:grid-cols-2">
                  {selectedPaddySiloVarieties.length > 0 ? (
                    <div className="rounded-2xl border border-border bg-white px-2 py-1 text-[10px] leading-snug">
                      <div className="uppercase tracking-wide text-muted-foreground">{t("Variety")}</div>
                      <div className="mt-1 font-medium text-[11px]">
                              {selectedPaddySiloVarieties.join(", ")}
                      </div>
                    </div>
                  ) : null}
                  {selectedPaddySiloProcesses.length > 0 ? (
                    <div className="rounded-2xl border border-border bg-white px-2 py-1 text-[10px] leading-snug">
                      <div className="uppercase tracking-wide text-muted-foreground">{t("Process")}</div>
                      <div className="mt-1 font-medium text-[11px]">
                        {selectedPaddySiloProcesses.join(", ")}
                      </div>
                    </div>
                  ) : null}
                  <div className="rounded-2xl border border-border bg-white px-2 py-1 text-[10px] leading-snug">
                    <div className="uppercase tracking-wide text-muted-foreground">{t("Current silo qty")}</div>
                    <div className="mt-1 font-medium text-[11px]">{ton(toQtlFromTon(Number(selectedPaddySiloRow?.quantity || 0)))}</div>
                  </div>
                </div>
              </div>
            </div>
            {showAlternateAllocation && selectedAlternatePaddySilo ? (
              <div className="rounded-2xl border border-border bg-slate-50 p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">{t("Alternate allocation")}</div>
                <div className="mt-1 font-semibold">{paddySiloById.get(selectedAlternatePaddySilo) || "—"}</div>
                <div className="text-muted-foreground">{t("Batti:")}{' '}{battiById.get(selectedAlternateBatti) || battiById.get(selectedBatti) || "—"}</div>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDialogOpen(false)}>{t("Cancel")}</Button>
            <Button
              onClick={() => {
                if (hasSiloMismatch) {
                  setConfirmDialogOpen(false);
                  setMismatchDialogOpen(true);
                  return;
                }
                setConfirmDialogOpen(false);
                recordProduction.mutate();
              }}
              disabled={recordProduction.isPending}
            >
              {recordProduction.isPending ? "Issuing..." : "Confirm issue"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={mismatchDialogOpen} onOpenChange={setMismatchDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Potential silo mismatch")}</DialogTitle>
          </DialogHeader>
          <div className="rounded-2xl border border-rose-300 bg-rose-50 px-3 py-3 text-sm text-rose-900">
            <div className="font-semibold">{t("Warning")}</div>
            <div className="mt-1">{t("The selected input batch does not match this silo’s current contents.")}</div>
            <div className="mt-2 space-y-1 text-[11px] text-rose-800">
              {primarySiloMismatch ? (
                <div>
                  {t("Primary silo may not match:")}{' '}{primaryVarietyMismatch ? `Variety ${selectedProductionVariety}` : ""}
                  {primaryVarietyMismatch && primaryProcessMismatch ? " and " : ""}
                  {primaryProcessMismatch ? `Process ${selectedProductionProcess}` : ""}.
                </div>
              ) : null}
              {alternateSiloMismatch ? (
                <div>
                  {t("Alternate silo may not match:")}{' '}{alternateVarietyMismatch ? `Variety ${selectedProductionVariety}` : ""}
                  {alternateVarietyMismatch && alternateProcessMismatch ? " and " : ""}
                  {alternateProcessMismatch ? `Process ${selectedProductionProcess}` : ""}.
                </div>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMismatchDialogOpen(false)}>{t("Cancel")}</Button>
            <Button
              onClick={() => {
                setMismatchDialogOpen(false);
                recordProduction.mutate();
              }}
              disabled={recordProduction.isPending}
            >
              {t("Continue anyway")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

          {/* Loading activities (Paddy Silos) */}
          <Card className="p-6 mb-6">
        <h2 className="font-semibold text-lg mb-4">{t("Loading")}</h2>
        {loadingByIssue && loadingByIssue.length > 0 ? (
          <div className="space-y-4">
            {loadingByIssue.map((group: any) => {
              const issue = group.issue;
              const batchLabel = normalizeIssueName(issue?.issue_name || "INPUT BATCH");
              const processLabel = issue?.process || group.allocations?.[0]?.loading_process || "—";
              const varietyLabel = issue?.paddy_batches?.variety || group.allocations?.[0]?.loading_variety || "—";
              const battiNames = Array.from(new Set((group.allocations || []).map((a: any) => battiById.get(a.loading_batti_id) || "—")));
              return (
                <Card key={String(group.issueId || Math.random())} className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-medium text-sm">{batchLabel}</div>
                      <div className="text-xs text-muted-foreground">{battiNames.join(", ")} · {sentenceCaseProcess(processLabel)} · {varietyLabel}</div>
                      <div className="text-xs text-muted-foreground">{t("Total:")}{' '}{ton(group.totalQtyQtl || 0)} {' '}{t("· Issued:")}{' '}{issue?.issued_at ? fmtDate(new Date(issue.issued_at)) : "—"}</div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(group.allocations || []).map((s: any) => (
                      <div key={s.id} className="rounded border border-border p-3 bg-background">
                        <div className="flex justify-between items-start">
                          <div className="font-mono text-sm">{s.name}</div>
                          <div className="text-sm font-mono">{ton(s.loading_qty_qtl || 0)}</div>
                        </div>
                        <div className="text-xs text-muted-foreground mt-1">{t("Status:")}{' '}{(s.activity_status || "—").toUpperCase()} {s.loading_qty_qtl ? `(${ton(s.loading_qty_qtl)})` : ""}</div>
                        <div className="text-xs text-muted-foreground mt-1">{t("Started:")}{' '}{s.loading_started_at ? fmtDate(new Date(s.loading_started_at)) : "—"}</div>
                        <div className="text-xs text-muted-foreground mt-1">{t("Loaded:")}{' '}{s.loaded_at ? fmtDate(new Date(s.loaded_at)) : "—"}</div>
                        <div className="mt-3 flex gap-2">
                          {s.activity_status === "loading" ? (
                            <Button size="sm" onClick={async () => {
                              try {
                                await supabase.rpc("complete_silo_loading", { silo_id: s.id, expected_issue_id: s.loading_issue_id });
                                toast.success(t("Marked as holding"));
                                qc.invalidateQueries({ queryKey: ["paddy-silo-loading"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["storage-paddy-silos"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["storage-paddy-silos-issue"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["storage-places"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["silos-storage-places"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["storage-places-mill"], refetchType: "all" });
                                qc.invalidateQueries({ queryKey: ["paddy-issued-loading-issues", loadingSilos?.map((ss: any) => ss.loading_issue_id).filter(Boolean)] });
                              } catch (err: any) {
                                console.debug("complete_silo_loading failed:", err);
                                toast.error(err?.message || "Failed to complete loading");
                              }
                            }}>{t("Complete")}</Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">{t("No paddy silos currently loading.")}</div>
        )}
      </Card>

          {/* Issued Paddy Table */}
          <Card className="p-6 mb-6">
        <h2 className="font-semibold text-lg mb-4">{t("Issued Paddy Batches")}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("Batch Number")}</TableHead>
              <TableHead>{t("Owner")}</TableHead>
              <TableHead>{t("Process")}</TableHead>
              <TableHead>{t("Variety")}</TableHead>
              <TableHead>
                <TableSortHeader label={t("Lot")} sortKey="lot" currentSort={{ key: issuedSortKey, direction: issuedSortDirection }} onSort={(key) => toggleSort(key, issuedSortKey, issuedSortDirection, setIssuedSortKey, setIssuedSortDirection)} />
              </TableHead>
              <TableHead className="text-right">{t("Issued (ton)")}</TableHead>
              <TableHead className="text-right">{t("Used (ton)")}</TableHead>
              <TableHead className="text-right">{t("Remaining (ton)")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedIssuedRows.map((ip: any) => {
              const remaining = Number(ip.issued_qty || 0) - Number(ip.used_qty || 0);
              const issuedBatchLabel = ip.issue_name || ip.paddy_batches?.batch_number || "—";
              return (
                <TableRow key={ip.id}>
                  <TableCell className="font-mono text-sm">{issuedBatchLabel}</TableCell>
                  <TableCell className="text-sm">{ip.paddy_batches?.owner_name}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="bg-primary/10 text-primary-foreground border-primary/20">{sentenceCaseProcess(normalizeProcess(ip.process))}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="bg-emerald/10 text-emerald-900 border-emerald-200">{ip.paddy_batches?.variety || "Unknown"}</Badge>
                  </TableCell>
                  <TableCell className="text-sm font-mono">{getIssuedLot(ip) || "—"}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{qtl(ip.issued_qty || 0)}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{qtl(ip.used_qty || 0)}</TableCell>
                  <TableCell className={`text-right font-mono text-sm ${remaining > 0 ? "text-green-600" : "text-gray-400"}`}>{qtl(remaining)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

          {/* Recent Runs */}
          <Card className="p-6">
        <h2 className="font-semibold text-lg mb-4">{t("Recent Runs")}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <TableSortHeader label={t("Batch")} sortKey="paddy_batches.batch_number" currentSort={{ key: runSortKey, direction: runSortDirection }} onSort={(key) => toggleSort(key, runSortKey, runSortDirection, setRunSortKey, setRunSortDirection)} />
              </TableHead>
              <TableHead>
                <TableSortHeader label={t("Lot")} sortKey="lot" currentSort={{ key: runSortKey, direction: runSortDirection }} onSort={(key) => toggleSort(key, runSortKey, runSortDirection, setRunSortKey, setRunSortDirection)} />
              </TableHead>
              <TableHead>{t("Batti")}</TableHead>
              <TableHead>{t("Date")}</TableHead>
              <TableHead className="text-right">{t("Paddy Used")}</TableHead>
              <TableHead className="text-right">{t("Rice")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedRuns.map((r: any) => (
              <TableRow key={r.id}>
                <TableCell className="font-mono text-sm">{r.paddy_batches?.batch_number}</TableCell>
                <TableCell className="text-sm font-mono">{(r as any).paddy_batches?.paddy_intakes?.[0]?.lot_number || "—"}</TableCell>
                <TableCell className="text-sm">{battiById.get(r.batti_id) ?? "-"}</TableCell>
                <TableCell className="text-sm">{fmtDate(r.run_date)}</TableCell>
                <TableCell className="text-right font-mono text-sm">{qtl(r.paddy_used_qtl)}</TableCell>
                <TableCell className="text-right font-mono text-sm">{qtl(r.rice_qtl)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
          </Card>
    </div>
  );
}
