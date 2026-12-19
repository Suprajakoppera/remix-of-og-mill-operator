import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { sentenceCaseProcess } from "@/lib/format";
import { StorageActivityCard } from "@/components/storage-activity-card";
import { MillAnalysisDialog } from "@/components/mill-analysis-dialog";
import { useLanguage } from "@/lib/language";
import { getIntlLocale } from "@/lib/language-settings";

export const Route = createFileRoute("/_authenticated/mill")({
  head: () => ({ meta: [{ title: "Mill — Rice Mill Ops" }] }),
  component: MillPage,
});

type MillTransfer = {
  id: string;
  source_silo_id: string;
  quantity: number;
  batch_number: string;
  variety: string;
  process: string;
  status: "issued" | "completed";
  issued_at: string;
  completed_at?: string | null;
  mill_analysis_records?: Array<Record<string, any>>;
};

function MillPage() {
  const { t } = useLanguage();
  const [tab, setTab] = useState("issue");
  const [selectedSource, setSelectedSource] = useState<any>(null);
  const [analysisTransfer, setAnalysisTransfer] = useState<MillTransfer | null>(null);
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const queryClient = useQueryClient();

  const { data: silos = [] } = useQuery({
    queryKey: ["mill-source-silos"],
    queryFn: async () => (await supabase.from("storage_places").select("id,name,type,quantity,capacity,activity_status").eq("type", "mill_paddy_silo").order("name")).data ?? [],
  });
  const { data: sourceEvents = [] } = useQuery({
    queryKey: ["mill-source-events"],
    queryFn: async () => (await supabase.from("drying_events").select("id,unload_silo_id,qty,variety,process,unloaded_at,created_at,paddy_issued_for_production!drying_events_paddy_issued_for_production_id_fkey(issue_name,process,paddy_batches(batch_number,variety))").eq("status", "unloaded").order("unloaded_at", { ascending: false })).data ?? [],
  });
  const { data: transfers = [] } = useQuery<MillTransfer[]>({
    queryKey: ["mill-transfers"],
    queryFn: async () => (await supabase.from("mill_transfers").select("*,paddy_batches(batch_number,variety),mill_analysis_records(*)").order("issued_at", { ascending: false })).data ?? [],
  });

  const eligibleSources = useMemo(() => {
    if (!selectedSource) return [];
    return sourceEvents.filter((event: any) => String(event.unload_silo_id) === String(selectedSource.id) && Number(event.qty) > 0);
  }, [selectedSource, sourceEvents]);
  const goingToMill = transfers.filter((transfer) => transfer.status === "issued");
  const transferredBatches = transfers.filter((transfer) => transfer.status === "completed");
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["mill-source-silos"] });
    queryClient.invalidateQueries({ queryKey: ["mill-source-events"] });
    queryClient.invalidateQueries({ queryKey: ["mill-transfers"] });
    queryClient.invalidateQueries({ queryKey: ["storage-recent-activity"] });
  };

  const issueToMill = useMutation({
    mutationFn: async (sourceEventId: string) => {
      const { error } = await supabase.rpc("issue_to_mill", { p_source_silo_id: selectedSource.id, p_source_event_id: sourceEventId });
      if (error) throw error;
    },
    onSuccess: () => { toast.success(t("Issued to Mill")); setSelectedSource(null); setTab("going"); refresh(); },
    onError: (error: any) => toast.error(error.message || "Failed to issue to Mill"),
  });

  const completeTransfer = useMutation({
    mutationFn: async (transferId: string) => {
      const { error } = await supabase.rpc("complete_mill_transfer", { p_mill_transfer_id: transferId });
      if (error) throw error;
    },
    onSuccess: () => { toast.success(t("Mill transfer completed")); refresh(); },
    onError: (error: any) => toast.error(error.message || "Failed to complete Mill transfer"),
  });

  const saveAnalysis = async (payload: any) => {
    setSavingAnalysis(true);
    try {
      const { error } = await supabase.rpc("record_mill_analysis", {
        p_mill_transfer_id: payload.transferId,
        p_stage: payload.stage,
        p_broken: payload.broken,
        p_rice: payload.rice,
        p_discolour_grain: payload.discolourGrain,
        p_moisture: payload.moisture,
      });
      if (error) throw error;
      toast.success(t("Mill analysis saved"));
      setAnalysisTransfer(null);
      refresh();
    } catch (error: any) {
      toast.error(error.message || "Failed to save Mill analysis");
    } finally { setSavingAnalysis(false); }
  };

  const transferCard = (transfer: MillTransfer, canComplete: boolean) => {
    const analysis = transfer.mill_analysis_records ?? [];
    return (
      <Card key={transfer.id} className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-lg font-semibold">{transfer.batch_number}</div>
            <div className="mt-1 text-sm text-muted-foreground">{transfer.quantity} {' '}{t("qtl •")}{' '}{transfer.variety || "—"} • {sentenceCaseProcess(transfer.process)}</div>
            <div className="mt-1 text-xs text-muted-foreground">{t("Issued:")}{' '}{new Date(transfer.issued_at).toLocaleString(getIntlLocale())}</div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setAnalysisTransfer(transfer)}>{t("Analysis")}{analysis.length ? ` (${analysis.length})` : ""}</Button>
            {canComplete ? <Button onClick={() => completeTransfer.mutate(transfer.id)} disabled={completeTransfer.isPending}>{t("COMPLETE TRANSFER")}</Button> : null}
          </div>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-4 rounded-md border border-border bg-muted/50 p-3 text-sm">
          <div><div className="text-xs text-muted-foreground">{t("Batch")}</div><div className="font-medium">{transfer.batch_number}</div></div>
          <div><div className="text-xs text-muted-foreground">{t("Quantity")}</div><div className="font-medium">{transfer.quantity} {' '}{t("qtl")}</div></div>
          <div><div className="text-xs text-muted-foreground">{t("Variety")}</div><div className="font-medium">{transfer.variety || "—"}</div></div>
          <div><div className="text-xs text-muted-foreground">{t("Process")}</div><div className="font-medium">{sentenceCaseProcess(transfer.process)}</div></div>
        </div>
        {analysis.length ? <div className="mt-3 text-xs text-muted-foreground">{t("Analysis recorded:")}{' '}{analysis.map((item: any) => item.stage).join(", ")}</div> : <div className="mt-3 text-xs text-muted-foreground">{t("No analysis recorded")}</div>}
      </Card>
    );
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={t("Mill")} description={t("Move material through the Mill.")} />
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="w-full justify-start">
          <TabsTrigger value="issue">{t("ISSUE TO MILL")}</TabsTrigger>
          <TabsTrigger value="going">{t("GOING TO MILL")}</TabsTrigger>
          <TabsTrigger value="transferred">{t("TRANSFERRED BATCHES")}</TabsTrigger>
        </TabsList>
        <TabsContent value="issue" className="space-y-4">
          <Card className="p-4"><div className="mb-3 text-sm text-muted-foreground">{t("Select the eligible source batch/silo.")}</div><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {silos.map((silo: any) => <StorageActivityCard key={silo.id} id={String(silo.id)} name={silo.name} type="Mill Paddy Silo" quantity={Number(silo.quantity || 0)} capacity={silo.capacity} isSelected={String(selectedSource?.id) === String(silo.id)} onClick={() => setSelectedSource(silo)} activity={silo.activity_status} inventory={[]} viewMode="graphics" siloGraphicType="paddy_silo" />)}
          </div></Card>
          {selectedSource ? <Card className="p-4"><div className="mb-3 font-semibold">{t("Eligible batches in")}{' '}{selectedSource.name}</div><div className="space-y-2">
            {eligibleSources.length ? eligibleSources.map((event: any) => <div key={event.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"><div><div className="font-medium">{event.paddy_issued_for_production?.paddy_batches?.batch_number || event.paddy_issued_for_production?.issue_name || "Source batch"}</div><div className="text-sm text-muted-foreground">{event.qty} {' '}{t("qtl •")}{' '}{event.variety || event.paddy_issued_for_production?.paddy_batches?.variety || "—"} • {sentenceCaseProcess(event.process || event.paddy_issued_for_production?.process)}</div></div><Button onClick={() => issueToMill.mutate(event.id)} disabled={issueToMill.isPending}>{t("ISSUE TO MILL")}</Button></div>) : <div className="text-sm text-muted-foreground">{t("No eligible source batches.")}</div>}
          </div></Card> : null}
        </TabsContent>
        <TabsContent value="going" className="space-y-4"><div className="text-lg font-semibold">{t("GOING TO MILL")}</div>{goingToMill.length ? goingToMill.map((transfer) => transferCard(transfer, true)) : <div className="text-sm text-muted-foreground">{t("No batches going to the Mill.")}</div>}</TabsContent>
        <TabsContent value="transferred" className="space-y-4"><div className="text-lg font-semibold">{t("TRANSFERRED BATCHES")}</div>{transferredBatches.length ? transferredBatches.map((transfer) => transferCard(transfer, false)) : <div className="text-sm text-muted-foreground">{t("No transferred batches.")}</div>}</TabsContent>
      </Tabs>
      <MillAnalysisDialog open={Boolean(analysisTransfer)} onOpenChange={(open) => { if (!open) setAnalysisTransfer(null); }} transfer={analysisTransfer} isSaving={savingAnalysis} onSave={saveAnalysis} />
    </div>
  );
}
