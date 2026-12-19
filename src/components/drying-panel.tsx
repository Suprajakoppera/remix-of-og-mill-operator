import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { isStorageLocationHolding } from "@/lib/storage-activity";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { qtl, fmtDate } from "@/lib/format";
import { GodownPhotoInput } from "./godown-photo-input";
import { useLanguage } from "@/lib/language";

export function DryingPanel() {
  const { t } = useLanguage();
  const qc = useQueryClient() as any;
  const { data: batches } = useQuery({
    queryKey: ["batches-drying"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_batches")
          .select("*")
          .eq("status", "drying")
          .order("created_at", { ascending: false })
      ).data ?? [],
  });

  if (!batches || batches.length === 0) {
    return (
      <Card className="p-5">
        <h3 className="font-semibold mb-2">Batches in Drying</h3>
        <p className="text-sm text-muted-foreground">No batches currently drying.</p>
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <h3 className="font-semibold mb-3">Batches in Drying ({batches.length})</h3>
      <div className="space-y-3">
        {batches.map((b: any) => (
          <DryingRow key={b.id} batch={b} onDone={() => qc.invalidateQueries()} />
        ))}
      </div>
    </Card>
  );
}

function DryingRow({ batch, onDone }: { batch: any; onDone: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [location, setLocation] = useState(batch.location ?? "");
  const [target, setTarget] = useState<
    "stored" | "direct_production" | "godown" | "silo" | "dry_run_reverse"
  >("stored");
  const [process, setProcess] = useState<string>("raw rice");
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [godownLot, setGodownLot] = useState("");
  const [godownQty, setGodownQty] = useState(String(batch.remaining_qtl || 0));
  const [godownRemarks, setGodownRemarks] = useState("");
  const [existingBatch, setExistingBatch] = useState<any>(null);
  const [showExistingBatchDialog, setShowExistingBatchDialog] = useState(false);
  const [pendingGodownPayload, setPendingGodownPayload] = useState<{
    lotNumber: string;
    qty: number;
    remarks: string | null;
    godownLocation: string;
    existingBatchId: string | null;
  } | null>(null);
  const [selectedSiloId, setSelectedSiloId] = useState<string | null>(null);
  const processOptions = [
    { value: "raw rice", label: "Raw Rice" },
    { value: "steam rice", label: "Steam" },
    { value: "boiled", label: "Boiled" },
    { value: "half boiled", label: "Half Boiled" },
    { value: "double boiled", label: "Double Boiled" },
  ];

  const { data: paddySilos = [] } = useQuery({
    queryKey: ["storage-paddy-silos"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select(
            "id, name, quantity, capacity, activity_status, loading_started_at, loaded_at, loading_started_by, loading_completed_by, loading_issue_id, loading_qty_qtl, loading_batti_id, loading_process, loading_variety",
          )
          .eq("type", "paddy_silo")
          .order("name")
      ).data ?? [],
  });

  const uniquePaddySilos = useMemo(() => {
    const seen = new Set<string>();
    return (paddySilos ?? [])
      .filter((s: any) => {
        const idKey = String(s.id ?? "").trim();
        if (!idKey || seen.has(idKey)) return false;
        seen.add(idKey);
        return true;
      })
      .sort((a: any, b: any) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [paddySilos]);

  const { data: dryers = [] } = useQuery({
    queryKey: ["storage-dryers"],
    queryFn: async () =>
      (
        await supabase
          .from("storage_places")
          .select("id, name, quantity, capacity, activity_status, drying_status, drying_session_id")
          .eq("type", "dryer")
          .order("name")
      ).data ?? [],
  });

  const uniqueDryers = useMemo(() => {
    const seen = new Set<string>();
    return (dryers ?? [])
      .filter((d: any) => {
        const idKey = String(d.id ?? "").trim();
        if (!idKey || seen.has(idKey)) return false;
        seen.add(idKey);
        return true;
      })
      .sort((a: any, b: any) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [dryers]);

  const finish = useMutation({
    mutationFn: async (payload?: {
      lotNumber?: string;
      qty?: number;
      remarks?: string | null;
      godownLocation?: string;
      addToExisting?: boolean;
      existingBatchId?: string | null;
      siloId?: string | null;
    }) => {
      // Handle dry run reversal - return paddy to lot without creating duplicate batch
      if (target === "dry_run_reverse") {
        if (!batch.batch_id) throw new Error("No source batch found");

        // Find the auto-issued batch for this intake that hasn't been reversed
        const { data: autoIssued, error: findErr } = await supabase
          .from("paddy_issued_for_production")
          .select("id, batch_id, issued_qty")
          .eq("batch_id", batch.batch_id)
          .eq("auto_issued", true)
          .eq("is_reversed", false)
          .maybeSingle();

        if (findErr) throw findErr;
        if (!autoIssued) throw new Error("No auto-issued batch found to reverse");

        // Mark the auto-issued production batch as reversed
        const { error: revErr } = await supabase
          .from("paddy_issued_for_production")
          .update({ is_reversed: true, status: "reversed" })
          .eq("id", autoIssued.id);
        if (revErr) throw revErr;

        // Restore intake batch remaining quantity and set status back to drying
        const issuedQty = Number(autoIssued.issued_qty || 0);
        const newRemaining = Math.max(0, Number(batch.remaining_qtl || 0) + issuedQty);
        const { error: intakeErr } = await supabase
          .from("paddy_batches")
          .update({ remaining_qtl: newRemaining, status: "drying" })
          .eq("id", batch.id);
        if (intakeErr) throw intakeErr;

        // Clear any production_runs that were created for the auto-issued batch
        try {
          const { error: clearRunsErr } = await supabase
            .from("production_runs")
            .update({
              paddy_used_qtl: 0,
              rice_qtl: 0,
              bran_qtl: 0,
              broken_rice_qtl: 0,
              husk_qtl: 0,
              notes: "Dry run reversed",
            })
            .eq("paddy_issued_for_production_id", autoIssued.id);
          if (clearRunsErr)
            console.debug("Failed to clear production_runs for reversed auto-issue:", clearRunsErr);
        } catch (err) {
          console.debug("Clearing production_runs failed:", err);
        }

        // Record the reversal event
        try {
          const { error: evErr } = await supabase.rpc("record_input_batch_event", {
            paddy_issued_id: autoIssued.id,
            action: "dry_run_reversed",
            summary: `Dry run reversed: ${batch.batch_number} — ${autoIssued.issued_qty} ton returned to lot`,
            details: {
              intake_batch_id: batch.id,
              reversed_issued_batch_id: autoIssued.id,
              quantity: autoIssued.issued_qty,
            },
          });
          if (evErr) console.debug("record_input_batch_event returned:", evErr);
        } catch (err) {
          console.debug("record_input_batch_event failed:", err);
        }

        return;
      }

      if (target === "stored" && !location.trim()) throw new Error("Enter storage location");
      if (target === "godown") {
        const lotNumber = (payload?.lotNumber || "").trim();
        const qty = payload?.qty ?? 0;
        const remarksInput = payload?.remarks ?? null;
        const godownLocation = payload?.godownLocation || "";
        const addToExisting = payload?.addToExisting ?? false;
        const existingBatchId = payload?.existingBatchId ?? null;

        if (!godownLocation.trim()) throw new Error("Enter godown / storage location");
        if (!lotNumber) throw new Error("Enter lot number");
        if (!qty || qty <= 0) throw new Error("Enter a positive quantity");
        if (qty > Number(batch.remaining_qtl || 0))
          throw new Error("Cannot move more than remaining quantity in dryer");

        let targetBatchId: string | null = null;
        if (existingBatchId && addToExisting) {
          targetBatchId = existingBatchId;
          const newNet = Number(existingBatch?.remaining_qtl || 0) + qty;
          const { error: upErr } = await supabase
            .from("paddy_batches")
            .update({
              net_quantity_qtl: newNet,
              remaining_qtl: newNet,
              status: "available",
            })
            .eq("id", targetBatchId);
          if (upErr) throw upErr;
          const { error: piErr } = await supabase.from("paddy_intakes").insert({
            batch_id: targetBatchId,
            intake_date: new Date().toISOString().slice(0, 10),
            gross_weight_qtl: qty,
            tare_weight_qtl: 0,
            deduction_qtl: 0,
            net_quantity_qtl: qty,
            lot_number: lotNumber,
            remarks: remarksInput || null,
          });
          if (piErr) throw piErr;
        }

        if (!targetBatchId) {
          const { data: bn, error: bnErr } = await supabase.rpc("next_batch_number");
          if (bnErr) throw bnErr;
          const batchNumber =
            (bn as any) &&
            (typeof bn === "string"
              ? bn
              : Array.isArray(bn)
                ? bn[0]
                : (bn as any).next_batch_number || null);
          if (!batchNumber) throw new Error("Failed to generate batch number");

          const newBatchPayload: any = {
            batch_number: batchNumber,
            owner_name: batch.owner_name || null,
            owner_type: batch.owner_type || null,
            variety: batch.variety || batch?.paddy_batches?.variety || null,
            net_quantity_qtl: qty,
            remaining_qtl: qty,
            moisture_pct: batch.moisture_pct || null,
            storage_choice: "stored",
            location: godownLocation.trim() || null,
            storage_image_url: imagePath || null,
            status: "available",
          };
          const { data: created, error: cbErr } = await supabase
            .from("paddy_batches")
            .insert(newBatchPayload)
            .select()
            .single();
          if (cbErr) throw cbErr;
          targetBatchId = created?.id ?? null;
          if (!targetBatchId) throw new Error("Failed to create paddy batch");
          const { error: piErr2 } = await supabase.from("paddy_intakes").insert({
            batch_id: targetBatchId,
            intake_date: new Date().toISOString().slice(0, 10),
            gross_weight_qtl: qty,
            tare_weight_qtl: 0,
            deduction_qtl: 0,
            net_quantity_qtl: qty,
            lot_number: lotNumber,
            remarks: remarksInput || null,
          });
          if (piErr2) throw piErr2;
        }

        const remainingAfter = Math.max(0, Number(batch.remaining_qtl || 0) - qty);
        const { error: updIntakeErr } = await supabase
          .from("paddy_batches")
          .update({
            remaining_qtl: remainingAfter,
            status: remainingAfter > 0 ? "drying" : "available",
          })
          .eq("id", batch.id);
        if (updIntakeErr) throw updIntakeErr;

        try {
          const { error: evErr } = await supabase.rpc("record_input_batch_event", {
            paddy_issued_id: null,
            action: "unloaded_to_godown",
            summary: `Unloaded to godown: ${lotNumber} — ${qty} ton`,
            details: {
              origin_intake_batch_id: batch.id,
              created_paddy_batch_id: targetBatchId,
              lot_number: lotNumber,
              quantity: qty,
              godown_location: godownLocation.trim(),
            },
          });
          if (evErr) console.debug("record_input_batch_event returned:", evErr);
        } catch (err) {
          console.debug("record_input_batch_event failed:", err);
        }
        return;
      }

      // Unload directly into a paddy silo without creating paddy_batches/paddy_intakes
      if (target === "silo") {
        const qty = payload?.qty ?? Number(godownQty || 0);
        const siloId = payload?.siloId || selectedSiloId;
        if (!siloId) throw new Error("Select a paddy silo");
        if (!qty || qty <= 0) throw new Error("Enter a positive quantity");
        if (qty > Number(batch.remaining_qtl || 0))
          throw new Error("Cannot move more than remaining quantity in dryer");

        // check silo capacity
        const siloRes = await supabase
          .from("storage_places")
          .select("quantity, capacity")
          .eq("id", siloId)
          .maybeSingle();
        if (siloRes.error) throw siloRes.error;
        const currentQty = Number(siloRes.data?.quantity ?? 0);
        const capacity = siloRes.data?.capacity;
        if (capacity != null && currentQty + qty > Number(capacity)) {
          throw new Error("Selected silo does not have enough free capacity");
        }

        // update silo quantity
        const { error: upSiloErr } = await supabase
          .from("storage_places")
          .update({ quantity: currentQty + qty })
          .eq("id", siloId);
        if (upSiloErr) throw upSiloErr;

        // update intake batch remaining/status
        const remainingAfter = Math.max(0, Number(batch.remaining_qtl || 0) - qty);
        const { error: updIntakeErr2 } = await supabase
          .from("paddy_batches")
          .update({
            remaining_qtl: remainingAfter,
            status: remainingAfter > 0 ? "drying" : "available",
          })
          .eq("id", batch.id);
        if (updIntakeErr2) throw updIntakeErr2;

        // Add a drying event record so the silo page can derive inventory and batch traceability.
        try {
          const now = new Date().toISOString();
          let paddyIssuedForProductionId: string | null = null;
          if (batch.batch_id) {
            const issueName = `DRYING UNLOAD ${batch.batch_number || batch.batch_id}`;
            const { data: authUser } = await supabase.auth.getUser();
            const currentEmail = authUser?.data?.user?.email ?? null;
            const { data: createdIssue, error: issueError } = await supabase
              .from("paddy_issued_for_production")
              .insert({
                batch_id: batch.batch_id,
                issued_qty: qty,
                issued_date: now,
                issue_name: issueName,
                issued_by_email: currentEmail,
                issued_at: now,
                process: "raw rice",
              })
              .select("id")
              .single();
            if (issueError) throw issueError;
            paddyIssuedForProductionId = createdIssue?.id ?? null;
          }

          const { error: eventError } = await supabase.from("drying_events").insert({
            dryer_id: null,
            paddy_silo_id: null,
            unload_silo_id: siloId,
            qty,
            status: "unloaded",
            created_at: now,
            unloaded_at: now,
            paddy_issued_for_production_id: paddyIssuedForProductionId,
          });
          if (eventError) throw eventError;
        } catch (err) {
          console.debug("Failed to persist direct silo unload traceability:", err);
        }

        // record event (non-input-batch)
        try {
          const { error: evErr } = await supabase.rpc("record_input_batch_event", {
            paddy_issued_id: null,
            action: "unloaded_to_silo",
            summary: `Unloaded to silo: ${siloId} — ${qty} ton`,
            details: {
              origin_intake_batch_id: batch.id,
              target_silo_id: siloId,
              quantity: qty,
            },
          });
          if (evErr) console.debug("record_input_batch_event returned:", evErr);
        } catch (err) {
          console.debug("record_input_batch_event failed:", err);
        }

        return;
      }

      if (target === "stored" || target === "direct_production") {
        const newStatus = "available";
        const { error } = await supabase
          .from("paddy_batches")
          .update({
            status: newStatus,
            storage_choice: target,
            location: location.trim() || null,
            storage_image_url: target === "stored" ? imagePath : null,
          })
          .eq("id", batch.id);
        if (error) throw error;
        if (target === "direct_production") {
          const processValue = process || "raw rice";
          if (!batch.batch_id)
            throw new Error("Cannot send to production without a source paddy batch.");

          const issueName =
            `DRYING DIRECT PRODUCTION ${batch.batch_number || batch.batch_id || ""}`.trim();
          const { data: createdIssue, error: issueError } = await supabase
            .from("paddy_issued_for_production")
            .insert({
              batch_id: batch.batch_id,
              issued_qty: Number(batch.remaining_qtl || 0),
              used_qty: 0,
              issued_date: new Date().toISOString(),
              issue_name: issueName,
              issued_by_email: (await supabase.auth.getUser()).data?.user?.email || null,
              issued_at: new Date().toISOString(),
              process: processValue,
              auto_issued: true,
            })
            .select("id")
            .single();
          if (issueError) throw issueError;
          const issueId = createdIssue?.id;
          if (!issueId)
            throw new Error("Failed to create input batch record for direct production.");

          const { error: pe } = await supabase.from("production_runs").insert({
            batch_id: batch.batch_id,
            paddy_issued_for_production_id: issueId,
            run_date: new Date().toISOString().slice(0, 10),
            paddy_used_qtl: Number(batch.remaining_qtl || 0),
            rice_qtl: 0,
            bran_qtl: 0,
            broken_rice_qtl: 0,
            husk_qtl: 0,
            notes: "Auto-issued after drying",
            process: processValue,
          });
          if (pe) throw pe;
        }
      }
    },
    onSuccess: () => {
      toast.success("Drying complete");
      setOpen(false);
      onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3 last:border-0">
      <div className="text-sm min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-primary">{batch.batch_number}</span>
          <Badge variant="secondary" className="bg-warning/20 text-warning-foreground">
            Drying
          </Badge>
        </div>
        <div className="text-xs text-muted-foreground truncate">
          {batch.owner_name} · {qtl(batch.net_quantity_qtl)} · yard: {batch.location || "—"} ·{" "}
          {fmtDate(batch.created_at)}
        </div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button size="sm">Mark Drying Done</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete drying — {batch.batch_number}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Next step</Label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={target === "stored" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget("stored")}
                >
                  Move to Storage
                </Button>
                <Button
                  type="button"
                  variant={target === "godown" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget("godown")}
                >
                  Unload to Godown
                </Button>
                <Button
                  type="button"
                  variant={target === "silo" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget("silo")}
                >
                  Unload to Silo
                </Button>
                <Button
                  type="button"
                  variant={target === "direct_production" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget("direct_production")}
                >
                  Send to Production
                </Button>
                <Button
                  type="button"
                  variant={target === "dry_run_reverse" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget("dry_run_reverse")}
                >
                  Dry Run - Return to Lot
                </Button>
              </div>
            </div>
            {target === "stored" && (
              <>
                <div className="space-y-2">
                  <Label>Godown / Storage Location</Label>
                  <Input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Godown A — Stack 3"
                  />
                </div>
                <GodownPhotoInput
                  value={imagePath}
                  onChange={setImagePath}
                  label="Godown Storage Photo (optional)"
                  folder="drying-done"
                />
              </>
            )}
            {target === "godown" && (
              <>
                <div className="space-y-2">
                  <Label>Godown / Storage Location</Label>
                  <Input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Godown A — Stack 3"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Lot Number</Label>
                    <Input
                      id="godown-lot"
                      value={godownLot}
                      onChange={(e) => setGodownLot(e.target.value)}
                      placeholder="Enter lot number"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Quantity (ton)</Label>
                    <Input
                      id="godown-qty"
                      type="number"
                      step="0.001"
                      value={godownQty}
                      onChange={(e) => setGodownQty(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2 mt-2">
                  <Label>Remarks (optional)</Label>
                  <Input
                    id="godown-remarks"
                    value={godownRemarks}
                    onChange={(e) => setGodownRemarks(e.target.value)}
                  />
                </div>
              </>
            )}
            {target === "silo" && (
              <>
                <div className="space-y-2">
                  <Label>Select Paddy Silo</Label>
                  <Select onValueChange={(v) => setSelectedSiloId(v)} value={selectedSiloId ?? ""}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose silo" />
                    </SelectTrigger>
                    <SelectContent>
                      {paddySilos.map((s: any) => (
                        <SelectItem
                          key={s.id}
                          value={s.id}
                          disabled={!isStorageLocationHolding(s.activity_status, s.drying_status)}
                        >
                          {s.name} — {qtl(s.quantity)} / {s.capacity ? qtl(s.capacity) : "—"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Quantity (ton)</Label>
                    <Input
                      id="silo-qty"
                      type="number"
                      step="0.001"
                      value={godownQty}
                      onChange={(e) => setGodownQty(e.target.value)}
                    />
                  </div>
                </div>
              </>
            )}
            {target === "direct_production" && (
              <>
                <div className="space-y-2">
                  <Label>Select Process</Label>
                  <Select value={process} onValueChange={(value) => setProcess(value)}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose process" />
                    </SelectTrigger>
                    <SelectContent>
                      {processOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">
                  A production run for {qtl(batch.remaining_qtl)} will be created and appear in
                  Production Output for recovery entry.
                </p>
              </>
            )}
            {target === "dry_run_reverse" && (
              <>
                <div className="rounded-md bg-blue-50 border border-blue-200 p-3">
                  <p className="text-sm text-blue-900">
                    <strong>Dry Run Reversal:</strong> Returns {qtl(batch.remaining_qtl)} back to
                    the original lot without creating a new batch. The auto-issued production batch
                    will be marked as reversed.
                  </p>
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (target === "godown") {
                  finish.mutate({
                    lotNumber: godownLot,
                    qty: Number(godownQty || 0),
                    remarks: godownRemarks || null,
                    godownLocation: location,
                    existingBatchId: existingBatch?.id ?? null,
                    addToExisting: Boolean(existingBatch),
                  });
                  return;
                }
                if (target === "silo") {
                  finish.mutate({
                    qty: Number(godownQty || 0),
                    siloId: selectedSiloId,
                  });
                  return;
                }
                finish.mutate(undefined);
              }}
              disabled={finish.isPending}
            >
              {finish.isPending ? "Saving…" : "Confirm Done"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
