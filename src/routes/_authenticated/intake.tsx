import { createFileRoute } from "@tanstack/react-router";
import {
  findPartyByName,
  insertOrReuseParty,
  resolveTruckOwner,
  truckOwnerUpdates,
} from "@/lib/party-match";
import { useState, useEffect, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { parseRate, pendingUnloadPrefill, unloadAmount } from "@/lib/intake-deduction";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { useLanguage } from "@/lib/language";
import { getIntlLocale } from "@/lib/language-settings";
import { qtl, ton, fmtDate, fmtDateTime, fmtAmount } from "@/lib/format";
import { isStorageLocationHolding } from "@/lib/storage-activity";
import { GodownPhotoInput } from "@/components/godown-photo-input";
import { StorageActivityCard } from "@/components/storage-activity-card";
import { buildPaddyEntries } from "@/lib/inventory";
import { LabelChips, PercentChips, TextChips } from "@/components/percent-chips";
import {
  filterLotSuggestions,
  lotSuggestionLabel,
  lotSuggestions,
  type LotRow,
} from "@/lib/lot-suggestions";
import { sameBadgeText } from "@/lib/badge-presets";
import { useBadgePresets } from "@/lib/use-badge-presets";
import { buildTruckDirectory } from "@/lib/truck-suggestions";
import {
  hasIntakeDraftContent,
  newIntakeDraftKey,
  pickUnloadForm,
  unloadDraftKey,
  type UnloadDraft,
} from "@/lib/intake-drafts";
import { supabase as typedSupabase } from "@/integrations/supabase/client";
import { useSession } from "@/lib/auth";
import { canonicalVariety, distinctVarieties, suggestVarieties } from "@/lib/variety-suggestions";

const intakeProcessOptions = [
  { value: "raw rice", label: "Raw Rice" },
  { value: "steam rice", label: "Steam Rice" },
  { value: "boiled", label: "Boiled" },
  { value: "half boiled", label: "Half Boiled" },
  { value: "double boiled", label: "Double Boiled" },
];

export const Route = createFileRoute("/_authenticated/intake")({
  head: () => ({ meta: [{ title: "Paddy Intake — Rice Mill Ops" }] }),
  component: Intake,
});

function qtlInputToStoredTon(value: number | string | null | undefined): number {
  const v = Number(value ?? 0);
  return Number.isFinite(v) ? v / 10 : 0;
}

function QtlTonPair({
  value,
  label,
}: {
  value: number | string | null | undefined;
  label: string;
}) {
  const { t } = useLanguage();
  const qtlValue = Number(value ?? 0);
  const tonValue = qtlInputToStoredTon(qtlValue);
  const displayLabel = label.toUpperCase();

  return (
    <div className="rounded-md border border-border bg-muted/60 px-3 py-2 min-h-[62px]">
      <div className="text-[10px] font-medium uppercase tracking-[0.25em] text-muted-foreground">
        {displayLabel}
      </div>
      <div className="mt-2 font-mono text-base tabular-nums text-foreground">
        {tonValue.toLocaleString(getIntlLocale(), { maximumFractionDigits: 2 })} {' '}{t("ton")}</div>
    </div>
  );
}

function Intake() {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const { user } = useSession();
  const sanitizePhoneInput = (value: string, existingValue?: string) => {
    const digits = (value ?? "").replace(/\D/g, "");
    const existingDigits = (existingValue ?? "").replace(/\D/g, "");

    if (!digits) return "";
    if (existingDigits && digits === existingDigits) return existingValue ?? digits;
    if (digits.length > 10) {
      toast.error(t("Phone number cannot exceed 10 digits"));
      return digits.slice(0, 10);
    }
    return digits;
  };

  const [activeTab, setActiveTab] = useState<"new" | "pending" | "recent">("new");
  const DRAFT_KEY = "intake-form-draft";
  const COMPLETE_DRAFT_KEY = "intake-complete-draft";
  const PENDING_COMPLETE_KEY = "intake-pending-complete-draft";
  const ISSUE_BOXES_KEY = "intake-issue-boxes-draft";
  const UNLOAD_DRAFTS_KEY = "intake-unload-drafts";
  const defaultForm = {
    intake_date: new Date().toISOString().slice(0, 10),
    truck_number: "",
    truck_owner_party_id: "",
    truck_owner_name: "",
    truck_owner_number: "",
    owner_type: "private" as "private" | "government",
    owner_party_id: "",
    owner_name: "",
    owner_contact_no: "",
    truck_sheet_number: "",
    govt_centre_id: "",
    variety: "",
    gross: "",
    moisture: "",
    deduction_pct: "",
    purchase_rate_qtl: "",
    storage_choice: "stored" as "stored" | "drying" | "direct_production",
    remarks: "",
    storage_image_url: null as string | null,
  };
  const loadDraft = <T,>(key: string, defaultValue: T): T => {
    if (typeof window === "undefined") return defaultValue;
    try {
      const raw = sessionStorage.getItem(key) ?? localStorage.getItem(key);
      if (!raw) return defaultValue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(defaultValue)) {
        return (Array.isArray(parsed) ? parsed : defaultValue) as T;
      }
      if (defaultValue && typeof defaultValue === "object") {
        return { ...defaultValue, ...parsed } as T;
      }
      return parsed as T;
    } catch (e) {
      return defaultValue;
    }
  };
  const saveDraft = (key: string, value: any) => {
    if (typeof window === "undefined") return;
    try {
      const serialized = JSON.stringify(value);
      sessionStorage.setItem(key, serialized);
      localStorage.setItem(key, serialized);
    } catch (e) {}
  };
  const [form, setForm] = useState(() => loadDraft(DRAFT_KEY, defaultForm));
  const createIssueBox = () => ({
    ...defaultForm,
    id: `intake-box-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  const getInitialIssueBoxes = () => {
    const draft = loadDraft(ISSUE_BOXES_KEY, [createIssueBox()]);
    return Array.isArray(draft) && draft.length ? draft : [createIssueBox()];
  };
  const [issueBoxes, setIssueBoxes] = useState<any[]>(getInitialIssueBoxes);

  const updateIssueBox = (id: string, next: Partial<any>) => {
    setIssueBoxes((boxes) => boxes.map((box) => (box.id === id ? { ...box, ...next } : box)));
  };
  const applyTruckNumberToBox = (id: string, nextTruckNumber: string) => {
    const match = (truckOwners ?? []).find(
      (entry: any) =>
        normalizeIdValue(entry.truck_number || "") === normalizeIdValue(nextTruckNumber),
    );
    setIssueBoxes((boxes) =>
      boxes.map((box) => {
        if (box.id !== id) return box;
        return {
          ...box,
          truck_number: nextTruckNumber,
          truck_owner_party_id: match?.id || box.truck_owner_party_id,
          truck_owner_name: match?.owner_name || box.truck_owner_name,
          truck_owner_number: match?.owner_number || box.truck_owner_number,
        };
      }),
    );
  };
  const applyOwnerNameToBox = (id: string, nextOwnerName: string) => {
    const ownerMatch = (parties ?? []).find(
      (p: any) =>
        p.party_category !== "government" &&
        p.name.trim().toLowerCase() === nextOwnerName.trim().toLowerCase(),
    );
    setIssueBoxes((boxes) =>
      boxes.map((box) => {
        if (box.id !== id) return box;
        return {
          ...box,
          owner_name: nextOwnerName,
          owner_party_id: ownerMatch?.id || box.owner_party_id,
          owner_contact_no: ownerMatch?.phone || box.owner_contact_no,
        };
      }),
    );
  };
  /** The truck owner is also the paddy owner: copy name and phone across in one tap. */
  const copyTruckOwnerToOwner = (id: string) => {
    setIssueBoxes((boxes) =>
      boxes.map((box) => {
        if (box.id !== id) return box;
        const name = (box.truck_owner_name || "").trim();
        if (!name) return box;
        const match = (parties ?? []).find(
          (p: any) =>
            p.party_category !== "government" &&
            (p.name || "").trim().toLowerCase() === name.toLowerCase(),
        );
        return {
          ...box,
          owner_name: match?.name || name,
          owner_party_id: match?.id || "",
          owner_contact_no: box.truck_owner_number || match?.phone || "",
        };
      }),
    );
  };
  const addIssueBox = () => setIssueBoxes((boxes) => [...boxes, createIssueBox()]);
  const removeIssueBox = (id: string) =>
    setIssueBoxes((boxes) => {
      if (boxes.length === 1) return boxes;
      return boxes.filter((box) => box.id !== id);
    });

  const [pendingComplete, setPendingComplete] = useState<any>(() =>
    loadDraft(PENDING_COMPLETE_KEY, null),
  );
  const completeDefaultForm = {
    bag_size: "" as string,
    number_of_bags: "",
    lot_number: "",
    tare: "0",
    deduction: "0",
    deduction_pct: "0",
    process: "",
    remarks: "",
    batti_id: "",
    paddy_silo_id: "",
    start_location_id: "",
    storage_image_url: null as string | null,
    purchase_rate_qtl: "",
  };
  const [completeForm, setCompleteForm] = useState(() =>
    loadDraft(COMPLETE_DRAFT_KEY, completeDefaultForm),
  );
  const [bagSizeInputOpen, setBagSizeInputOpen] = useState(false);
  const badgePresets = useBadgePresets();

  const { data: previousBagSizes = [] } = useQuery({
    queryKey: ["bag-sizes"],
    queryFn: async () => {
      const res = await supabase
        .from("paddy_batches")
        .select("bag_size")
        .not("bag_size", "is", null)
        .order("created_at", { ascending: false });
      if (res.error) {
        console.error("bag sizes query error:", res.error);
        return [];
      }
      // Get unique bag sizes from all records
      const uniqueSizes = new Set<string>();
      (res.data ?? []).forEach((batch: any) => {
        if (batch.bag_size && batch.bag_size.trim()) {
          uniqueSizes.add(batch.bag_size.trim());
        }
      });
      return Array.from(uniqueSizes).sort();
    },
  });

  useEffect(() => saveDraft(DRAFT_KEY, form), [form]);
  useEffect(() => saveDraft(COMPLETE_DRAFT_KEY, completeForm), [completeForm]);
  useEffect(() => saveDraft(PENDING_COMPLETE_KEY, pendingComplete), [pendingComplete]);
  useEffect(() => saveDraft(ISSUE_BOXES_KEY, issueBoxes), [issueBoxes]);

  // What was typed for each pending unload, so Hide / Cancel never throws it away.
  const [unloadDrafts, setUnloadDrafts] = useState<Record<string, UnloadDraft<any>>>(() =>
    loadDraft(UNLOAD_DRAFTS_KEY, {}),
  );
  useEffect(() => saveDraft(UNLOAD_DRAFTS_KEY, unloadDrafts), [unloadDrafts]);
  const openUnloadId: string | undefined = pendingComplete?.id;
  useEffect(() => {
    if (!openUnloadId) return;
    setUnloadDrafts((drafts) => {
      const prev = drafts[openUnloadId];
      if (prev && JSON.stringify(prev.form) === JSON.stringify(completeForm)) return drafts;
      return { ...drafts, [openUnloadId]: { form: completeForm, at: prev ? Date.now() : 0 } };
    });
  }, [completeForm, openUnloadId]);

  // Drafts saved with the Save Draft button live in the database, so another device can continue.
  const { data: savedDrafts, isSuccess: savedDraftsLoaded } = useQuery({
    queryKey: ["intake-drafts"],
    queryFn: async () => {
      const { data, error } = await typedSupabase
        .from("intake_drafts")
        .select("draft_key, data, updated_at");
      if (error) throw error;
      return data ?? [];
    },
  });
  const findSavedDraft = (key: string) => (savedDrafts ?? []).find((row) => row.draft_key === key);
  const saveDraftToMill = useMutation({
    mutationFn: async (input: { key: string; data: unknown | null; notify?: boolean }) => {
      if (input.data === null) {
        const { error } = await typedSupabase
          .from("intake_drafts")
          .delete()
          .eq("draft_key", input.key);
        if (error) throw error;
        return;
      }
      const { error } = await typedSupabase.from("intake_drafts").upsert({
        draft_key: input.key,
        data: input.data as never,
        updated_at: new Date().toISOString(),
        updated_by: user?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: (_data, input) => {
      qc.invalidateQueries({ queryKey: ["intake-drafts"] });
      if (input.notify) toast.success(t("Draft saved"));
    },
    onError: (e: any) => toast.error(e.message),
  });
  const saveNewIntakeDraft = () => {
    if (!user) return;
    if (!hasIntakeDraftContent(issueBoxes)) {
      toast.error(t("Nothing to save yet"));
      return;
    }
    saveDraftToMill.mutate({
      key: newIntakeDraftKey(user.id),
      data: { boxes: issueBoxes },
      notify: true,
    });
  };
  const saveUnloadDraft = (intakeId: string) =>
    saveDraftToMill.mutate({
      key: unloadDraftKey(intakeId),
      data: { form: completeForm },
      notify: true,
    });
  const restoredNewDraft = useRef(false);
  useEffect(() => {
    if (restoredNewDraft.current || !user || !savedDraftsLoaded) return;
    restoredNewDraft.current = true;
    const boxes = (findSavedDraft(newIntakeDraftKey(user.id))?.data as any)?.boxes;
    if (hasIntakeDraftContent(boxes) && !hasIntakeDraftContent(issueBoxes)) {
      setIssueBoxes(boxes);
      toast.info(t("Saved draft restored"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, savedDraftsLoaded]);

  const { data: agencies } = useQuery({
    queryKey: ["govt-agencies"],
    queryFn: async () =>
      (await supabase.from("govt_agencies").select("*").order("name")).data ?? [],
  });
  const { data: parties } = useQuery({
    queryKey: ["parties"],
    queryFn: async () => (await supabase.from("parties").select("*").order("name")).data ?? [],
  });
  const { data: storagePlaces } = useQuery({
    queryKey: ["storage-places"],
    queryFn: async () => {
      try {
        const res = await supabase
          .from("storage_places")
          .select(
            "id, type, name, quantity, capacity, activity_status, loading_started_at, loaded_at, loading_started_by, loading_completed_by, loading_issue_id, loading_qty_qtl, loading_batti_id, loading_process, loading_variety, drying_status, drying_qty, unloading_qty, drying_started_at, drying_completed_at",
          )
          .order("name");
        if (res.error) throw res.error;
        if (res.data && res.data.length) return res.data;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.debug("storage-places detailed select failed:", err);
      }

      // Fallback: try a minimal select that is less likely to fail if new columns are missing
      try {
        const fb = await supabase
          .from("storage_places")
          .select("id, type, name, quantity, capacity")
          .order("name");
        return fb.data ?? [];
      } catch (err) {
        // eslint-disable-next-line no-console
        console.debug("storage-places fallback select failed:", err);
        return [];
      }
    },
  });
  const { data: siloIssued = [] } = useQuery({
    queryKey: ["intake-silos-issued"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_issued_for_production")
          .select(
            "id, issue_name, process, issued_at, paddy_batches(id, batch_number, owner_name, owner_type, variety, paddy_intakes(lot_number)), production_runs!paddy_issued_for_production_id(paddy_used_qtl, created_at, paddy_silo_id)",
          )
          .order("issued_at", { ascending: false })
      ).data ?? [],
  });
  const { data: siloDryingEvents = [] } = useQuery({
    queryKey: ["intake-silos-drying-events"],
    queryFn: async () =>
      (
        await supabase
          .from("drying_events")
          .select(
            "id, qty, status, dryer_id, paddy_silo_id, unload_silo_id, dried_plant_batch_id, dried_plant_batches(batch_number), created_at, unloaded_at, process, variety, issued_group_key, paddy_issued_for_production!drying_events_paddy_issued_for_production_id_fkey(issue_name, process, paddy_batches(batch_number, owner_name, variety, paddy_intakes(lot_number)))",
          )
          .order("created_at", { ascending: false })
      ).data ?? [],
  });
  const { data: paddySiloUnloadEvents = [] } = useQuery({
    queryKey: ["paddy-silo-unload-events"],
    queryFn: async () => {
      const res = await supabase
        .from("drying_events")
        .select("unload_silo_id, status, unloaded_at, created_at")
        .eq("status", "unloaded")
        .not("unload_silo_id", "is", null)
        .order("unloaded_at", { ascending: false });
      return res.data ?? [];
    },
  });
  const selectedSiloId = completeForm.paddy_silo_id || completeForm.start_location_id;
  const { data: selectedSilo } = useQuery({
    queryKey: ["storage-place", selectedSiloId],
    enabled: Boolean(selectedSiloId),
    queryFn: async () => {
      if (!selectedSiloId) return null;
      const res = await supabase
        .from("storage_places")
        .select("id, quantity, capacity, name")
        .eq("id", selectedSiloId)
        .maybeSingle();
      if (res.error) {
        console.error("selected silo query error", res.error);
        return null;
      }
      return res.data ?? null;
    },
  });
  const selectedBattiName =
    (storagePlaces ?? []).find((s: any) => s.id === completeForm.batti_id)?.name || "";
  const plantStoragePlaces = (storagePlaces ?? []).filter(
    (s: any) => s.type === "paddy_silo" || s.type === "godown_silos",
  );
  const availableGodowns = (storagePlaces ?? []).filter((s: any) =>
    ["godown", "godown_silos"].includes(s.type),
  );
  const { data: recent } = useQuery({
    queryKey: ["recent-intakes"],
    queryFn: async () =>
      (
        await supabase
          .from("paddy_intakes")
          .select("*, paddy_batches(batch_number, owner_name, variety)")
          .order("created_at", { ascending: false })
          .limit(10)
      ).data ?? [],
  });
  const { data: truckOwners = [] } = useQuery({
    queryKey: ["truck-owners"],
    queryFn: async () => {
      const [partyRes, intakeRes] = await Promise.all([
        supabase
          .from("parties")
          .select("id, name, phone, truck_number, party_category")
          .order("created_at", { ascending: false })
          .limit(1000),
        supabase
          .from("paddy_intakes")
          .select("truck_number, truck_owner_party_id")
          .not("truck_number", "is", null)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);
      if (partyRes.error || intakeRes.error) {
        console.error("truck owner query error:", partyRes.error || intakeRes.error);
        return [];
      }
      return buildTruckDirectory(partyRes.data ?? [], intakeRes.data ?? []);
    },
  });

  const { data: pendingIntakes = [] } = useQuery({
    queryKey: ["pending-unloads"],
    queryFn: async () => {
      // Consider an intake pending if net_quantity_qtl is 0 or NULL (not yet completed)
      const res = await supabase
        .from("paddy_intakes")
        .select(
          "id, intake_date, truck_number, gross_weight_qtl, moisture_pct, remarks, lot_number, purchase_rate_qtl, batch_id, batti_id, paddy_silo_id, unload_started_at, unload_completed_at, paddy_batches(batch_number, owner_name, owner_type, variety, process, storage_choice, status, govt_agency_id, location, deduction_pct, paddy_issued_for_production(process))",
        )
        .gt("gross_weight_qtl", 0)
        .is("unload_completed_at", null)
        .order("created_at", { ascending: false });
      if (res.error) {
        console.error("pending-unloads query error:", res.error);
        return [];
      }
      console.debug("pending-unloads data:", res.data);
      return res.data ?? [];
    },
  });

  const { data: lotRows = [] } = useQuery({
    queryKey: ["suggested-lots", pendingComplete?.id],
    queryFn: async (): Promise<LotRow[]> => {
      const res = await supabase
        .from("paddy_intakes")
        .select(
          "id, lot_number, paddy_silo_id, batti_id, unload_completed_at, paddy_batches!inner(variety, location, remaining_qtl)",
        )
        .not("lot_number", "is", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1000);
      if (res.error) {
        console.error("lot suggestion query error:", res.error);
        return [];
      }
      return (res.data ?? []).map((r: any) => {
        const batch = Array.isArray(r.paddy_batches) ? r.paddy_batches[0] : r.paddy_batches;
        return {
          intakeId: r.id,
          lotNumber: r.lot_number,
          variety: batch?.variety,
          location: batch?.location,
          paddySiloId: r.paddy_silo_id,
          battiId: r.batti_id,
          remainingQtl: batch?.remaining_qtl,
          unloadCompleted: Boolean(r.unload_completed_at),
        };
      });
    },
    enabled: Boolean(pendingComplete?.paddy_batches?.variety),
  });
  const lotChoices = filterLotSuggestions(
    lotSuggestions(lotRows, pendingComplete?.paddy_batches?.variety, {
      excludeIntakeId: pendingComplete?.id,
    }),
    completeForm.lot_number || "",
  );
  /** Lot chips beside the Lot Number label; `pickGodown` also selects the lot's godown. */
  const renderLotChips = (pickGodown: boolean) => (
    <LabelChips
      options={lotChoices.map((item) => ({
        label: lotSuggestionLabel(item),
        value: `${item.lot}|${item.location}`,
        active:
          (completeForm.lot_number || "").trim().toLowerCase() === item.lot.toLowerCase(),
      }))}
      onPick={(value) => {
        const item = lotChoices.find((c) => `${c.lot}|${c.location}` === value);
        if (!item) return;
        const godown = pickGodown
          ? (storagePlaces ?? []).find(
              (g: any) =>
                ["godown", "godown_silos"].includes(g.type) &&
                (g.name === item.location || g.id === item.paddySiloId),
            )
          : null;
        setCompleteForm({
          ...completeForm,
          lot_number: item.lot,
          ...(godown ? { start_location_id: godown.id, paddy_silo_id: godown.id } : {}),
        });
      }}
    />
  );

  const [varietyFocusBoxId, setVarietyFocusBoxId] = useState<string | null>(null);
  const { data: knownVarieties = [] } = useQuery({
    queryKey: ["known-varieties"],
    queryFn: async () => {
      const res = await supabase
        .from("paddy_batches")
        .select("variety")
        .not("variety", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000);
      return distinctVarieties((res.data ?? []).map((row: any) => row.variety));
    },
  });

  const normalizeIdValue = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const exactTruckNumber = normalizeIdValue(form.truck_number);
  const truckSuggestions = (truckOwners ?? [])
    .filter((row: any) => {
      if (!exactTruckNumber) return false;
      const truckNumber = normalizeIdValue(row.truck_number || "");
      if (!truckNumber) return false;
      if (truckNumber === exactTruckNumber) return false;
      return truckNumber.includes(exactTruckNumber);
    })
    .slice(0, 6);
  const ownerNameNeedle = form.truck_owner_name.trim().toLowerCase();
  const truckOwnerSuggestions = (truckOwners ?? [])
    .filter((row: any) => {
      if (!ownerNameNeedle) return false;
      const ownerName = (row.owner_name || "").toLowerCase();
      if (ownerName === ownerNameNeedle) return false;
      return ownerName.includes(ownerNameNeedle);
    })
    .slice(0, 6);
  const getTruckNumberSuggestionsForBox = (box: any) => {
    const needle = normalizeIdValue(box.truck_number || "");
    if (!needle) return [];
    return (truckOwners ?? [])
      .filter((row: any) => {
        const truckNumber = normalizeIdValue(row.truck_number || "");
        if (!truckNumber || truckNumber === needle) return false;
        return truckNumber.includes(needle);
      })
      .slice(0, 6);
  };
  const getTruckOwnerSuggestionsForBox = (box: any) => {
    const needle = (box.truck_owner_name || "").trim().toLowerCase();
    if (!needle) return [];
    return (truckOwners ?? [])
      .filter((row: any) => {
        const ownerName = (row.owner_name || "").trim().toLowerCase();
        if (!ownerName || ownerName === needle) return false;
        return ownerName.includes(needle);
      })
      .slice(0, 6);
  };
  const getOwnerSuggestionsForBox = (box: any) => {
    const needle = (box.owner_name || "").trim().toLowerCase();
    if (!needle) return [];
    return (parties ?? [])
      .filter((row: any) => {
        const name = (row.name || "").trim().toLowerCase();
        if (!name || name === needle || row.party_category === "government") return false;
        return name.includes(needle);
      })
      .slice(0, 6);
  };
  const net = +form.gross || 0;
  const grossQtlInDb = pendingComplete ? Number(pendingComplete.gross_weight_qtl ?? 0) * 10 : 0;
  const tareQtl = Number(completeForm.tare || 0);
  const deductionQtl = Number(completeForm.deduction || 0);
  const pendingPhysicalQtl = pendingComplete ? Math.max(0, grossQtlInDb - tareQtl) : 0;
  const pendingPayableQtl = Math.max(0, pendingPhysicalQtl - deductionQtl);
  const pendingPhysical = qtlInputToStoredTon(pendingPhysicalQtl);
  const pendingPayable = qtlInputToStoredTon(pendingPayableQtl);
  const unloadStarted = Boolean(pendingComplete?.unload_started_at);
  const selectedSiloAvailableCapacity =
    selectedSilo && selectedSilo.capacity != null
      ? Math.max(0, Number(selectedSilo.capacity || 0) - Number(selectedSilo.quantity || 0))
      : null;
  const cannotCompleteDueToSiloCapacity =
    selectedSiloAvailableCapacity != null && pendingPhysical > selectedSiloAvailableCapacity;

  const createIntakeEntry = async (entry: any) => {
    if (entry.owner_type !== "government" && !entry.owner_name.trim())
      throw new Error(t("Enter owner name"));
    if (entry.owner_type === "government") {
      if (!entry.govt_centre_id) throw new Error(t("Select government centre"));
      if (!entry.truck_sheet_number.trim()) throw new Error(t("Enter truck sheet number"));
    }
    if ((+entry.gross || 0) <= 0) throw new Error(t("Gross weight must be positive"));
    const trimmedOwnerName = entry.owner_name.trim();
    const ownerContactNo = sanitizePhoneInput(
      entry.owner_contact_no || "",
      (parties ?? []).find((p: any) => p.id === entry.owner_party_id)?.phone || "",
    );
    if (ownerContactNo !== (entry.owner_contact_no || "")) {
      throw new Error(t("Phone number cannot exceed 10 digits"));
    }
    let ownerParty = parties?.find((p: any) => p.id === entry.owner_party_id);
    if (entry.owner_type !== "government" && !ownerParty && trimmedOwnerName) {
      ownerParty = findPartyByName<any>(parties ?? [], trimmedOwnerName);
    }
    let ownerPartyId = entry.owner_party_id;
    if (ownerParty && ownerParty.id) {
      ownerPartyId = ownerParty.id;
    }
    if (entry.owner_type !== "government" && !ownerParty && trimmedOwnerName) {
      const newParty = await insertOrReuseParty(supabase, {
        name: trimmedOwnerName,
        party_category: "supplier",
        phone: ownerContactNo || null,
      });
      ownerParty = newParty as any;
      ownerPartyId = newParty?.id;
    }
    if (entry.owner_type !== "government" && ownerParty?.id) {
      const existingPhone = (ownerParty as any)?.phone || "";
      if (existingPhone !== ownerContactNo) {
        const { error: updatePartyError } = await supabase
          .from("parties")
          .update({ phone: ownerContactNo || null })
          .eq("id", ownerParty.id);
        if (updatePartyError) throw updatePartyError;
      }
    }
    const ownerName =
      entry.owner_type === "government"
        ? (agencies ?? [])
            .find((a: any) => a.id === entry.govt_centre_id)
            ?.name.replace(/^Paddy - /, "") || entry.owner_name
        : ownerParty?.name || entry.owner_name;
    if (entry.owner_type !== "government" && !ownerName) throw new Error(t("Owner name required"));

    const trimmedTruckNumber = entry.truck_number.trim();
    const trimmedTruckOwnerName = entry.truck_owner_name.trim();
    const truckOwnerPhone = sanitizePhoneInput(
      entry.truck_owner_number || "",
      (parties ?? []).find((p: any) => p.id === entry.truck_owner_party_id)?.phone || "",
    );
    if (truckOwnerPhone !== (entry.truck_owner_number || "")) {
      throw new Error(t("Phone number cannot exceed 10 digits"));
    }

    // The owner party saved just above may not be in the cached list yet.
    const knownParties: any[] = [...(parties ?? [])];
    if (ownerParty?.id && !knownParties.some((p: any) => p.id === ownerParty.id)) {
      knownParties.push(ownerParty);
    }
    let truckOwnerParty: any = resolveTruckOwner<any>(knownParties, {
      selectedId: entry.truck_owner_party_id,
      name: trimmedTruckOwnerName,
      truckNumber: trimmedTruckNumber,
    });

    if (!truckOwnerParty && (trimmedTruckNumber || trimmedTruckOwnerName || truckOwnerPhone)) {
      if (!trimmedTruckOwnerName)
        throw new Error(t("Truck owner name is required when truck details are provided"));
      truckOwnerParty = await insertOrReuseParty(supabase, {
        name: trimmedTruckOwnerName,
        party_category: "truck_owner",
        phone: truckOwnerPhone || null,
        truck_number: trimmedTruckNumber || null,
      });
    } else if (truckOwnerParty) {
      const updatePayload = truckOwnerUpdates(truckOwnerParty, {
        name: trimmedTruckOwnerName,
        phone: truckOwnerPhone,
        truckNumber: trimmedTruckNumber,
      });
      if (Object.keys(updatePayload).length > 0) {
        const { error: updateTruckOwnerError } = await supabase
          .from("parties")
          .update(updatePayload)
          .eq("id", truckOwnerParty.id);
        if (updateTruckOwnerError) throw updateTruckOwnerError;
      }
    }

    const { data: bn, error: bnErr } = await supabase.rpc("next_batch_number");
    if (bnErr) throw bnErr;
    const batchNumber =
      (bn as any) &&
      (typeof bn === "string"
        ? bn
        : Array.isArray(bn)
          ? bn[0]
          : (bn as any).next_batch_number || null);
    if (!batchNumber) throw new Error(t("Failed to generate batch number from the database"));

    const { data: batch, error: be } = await supabase
      .from("paddy_batches")
      .insert({
        batch_number: batchNumber,
        owner_type: entry.owner_type,
        owner_party_id: entry.owner_type === "private" ? ownerPartyId : null,
        owner_name: ownerName,
        govt_agency_id: entry.owner_type === "government" ? entry.govt_centre_id || null : null,
        variety: entry.variety || null,
        net_quantity_qtl: 0,
        remaining_qtl: 0,
        moisture_pct: entry.moisture ? +entry.moisture : null,
        deduction_pct: entry.deduction_pct ? +entry.deduction_pct : 0,
        storage_choice: entry.storage_choice,
        location: null,
        storage_image_url: null,
        status: entry.storage_choice === "drying" ? "drying" : "available",
      })
      .select()
      .single();
    if (be) throw be;
    const grossQtl = Number(entry.gross || 0);
    const grossTon = qtlInputToStoredTon(grossQtl);
    const { error: ie } = await supabase.from("paddy_intakes").insert({
      batch_id: batch.id,
      intake_date: entry.intake_date,
      truck_number: entry.truck_number || null,
      truck_owner_party_id: truckOwnerParty?.id || null,
      truck_sheet_number:
        entry.owner_type === "government" ? entry.truck_sheet_number.trim() : null,
      gross_weight_qtl: grossTon,
      tare_weight_qtl: 0,
      deduction_qtl: 0,
      net_quantity_qtl: 0,
      purchase_rate_qtl: entry.purchase_rate_qtl ? +entry.purchase_rate_qtl : null,
      moisture_pct: entry.moisture ? +entry.moisture : null,
      remarks: entry.remarks || null,
    });
    if (ie) throw ie;
    return batch;
  };

  const create = useMutation({
    mutationFn: async (entry: any = form) => createIntakeEntry(entry),
    onSuccess: (b, entry) => {
      toast.success(t("Batch {batch_number} issued to unload", { batch_number: b.batch_number }));
      qc.invalidateQueries({ refetchType: "all" });
      if (user && findSavedDraft(newIntakeDraftKey(user.id))) {
        const remaining = issueBoxes.filter((box) => box.id !== entry?.id);
        saveDraftToMill.mutate({
          key: newIntakeDraftKey(user.id),
          data: hasIntakeDraftContent(remaining) ? { boxes: remaining } : null,
        });
      }
      if (entry?.id && entry.id === (form as any).id) {
        setForm({ ...defaultForm, intake_date: new Date().toISOString().slice(0, 10) });
      } else if (entry?.id) {
        setIssueBoxes((boxes) => {
          const next = boxes.filter((box) => box.id !== entry.id);
          return next.length > 0 ? next : [createIssueBox()];
        });
      }
    },
    onError: (e: any) => toast.error(e.message),
  });

  const completeUnload = useMutation({
    mutationFn: async () => {
      if (!pendingComplete) throw new Error(t("Select a pending unload to complete"));
      const tare = qtlInputToStoredTon(completeForm.tare || 0);
      const deduction = qtlInputToStoredTon(completeForm.deduction || 0);
      const selectedLocationIds = [completeForm.paddy_silo_id, completeForm.batti_id].filter(
        (id): id is string => Boolean(id),
      );
      const availability = await supabase.rpc("assert_storage_locations_available", {
        p_storage_place_ids: Array.from(new Set(selectedLocationIds)),
      });
      if (availability.error) throw availability.error;
      // The rate is optional; a blank box leaves it for Pending Amounts.
      const rateUpdate = await supabase
        .from("paddy_intakes")
        .update({ purchase_rate_qtl: parseRate(completeForm.purchase_rate_qtl) })
        .eq("id", pendingComplete.id);
      if (rateUpdate.error) throw rateUpdate.error;
      const { data: completionResult, error: completionError } = await supabase.rpc(
        "complete_paddy_intake",
        {
          p_intake_id: pendingComplete.id,
          p_tare: tare,
          p_deduction: deduction,
          p_bag_size: completeForm.bag_size || null,
          p_number_of_bags: completeForm.number_of_bags
            ? Number(completeForm.number_of_bags)
            : null,
          p_lot_number: completeForm.lot_number || null,
          p_remarks: completeForm.remarks || null,
          p_process: completeForm.process || "raw rice",
          p_batti_id: completeForm.batti_id || null,
          p_paddy_silo_id: completeForm.paddy_silo_id || null,
          p_start_location_id: completeForm.start_location_id || null,
          p_storage_image_url: completeForm.storage_image_url || null,
        },
      );
      if (completionError) throw completionError;
      return completionResult;

      // Legacy frontend write sequence retained below for review only. The RPC above
      // is now the sole completion path so all existing writes commit atomically.
      /*
      const grossTon = Number(pendingComplete.gross_weight_qtl ?? 0);
      const physicalQty = Math.max(0, grossTon - tare);
      const payableQty = Math.max(0, physicalQty - deduction);

      const batchStatus = pendingComplete?.paddy_batches?.storage_choice === "drying" || pendingComplete?.paddy_batches?.storage_choice === "direct_production"
        ? "in_production"
        : "available";
      const batchUpdates: any = {
        net_quantity_qtl: physicalQty,
        remaining_qtl: physicalQty,
        status: batchStatus,
        storage_image_url: completeForm.storage_image_url || null,
        bag_size: completeForm.bag_size || null,
      };
      const { error: be } = await supabase.from("paddy_batches").update(batchUpdates).eq("id", pendingComplete.batch_id);
      if (be) throw be;
      // persist intake details: tare, deduction (quality deductions), lot, remarks,
      // and the selected batti and paddy silo (if provided)
      const intakeUpdatePayload: any = {
        tare_weight_qtl: tare,
        deduction_qtl: deduction,
        net_quantity_qtl: physicalQty,
        bag_size: completeForm.bag_size || null,
        number_of_bags: completeForm.number_of_bags ? +completeForm.number_of_bags : null,
        lot_number: (completeForm.lot_number || "").trim() || null,
        remarks: completeForm.remarks || null,
        unload_completed_at: new Date().toISOString(),
      };
      if (completeForm.batti_id) intakeUpdatePayload.batti_id = completeForm.batti_id;
      const isStoredDirect = pendingComplete?.paddy_batches?.storage_choice === "stored";
      const selectedSiloCandidate = isStoredDirect ? completeForm.paddy_silo_id : (completeForm.paddy_silo_id || completeForm.start_location_id);
      let selectedSiloId: string | null = null;
      if (!isStoredDirect && selectedSiloCandidate) {
        const siloCheck = await supabase.from("storage_places").select("id").eq("id", selectedSiloCandidate).maybeSingle();
        if (siloCheck.error) throw siloCheck.error;
        if (!siloCheck.data) throw new Error("Selected silo is invalid. Please choose a valid storage place before saving unload.");
        selectedSiloId = selectedSiloCandidate;
        intakeUpdatePayload.paddy_silo_id = selectedSiloId;
      }

      let intakeUpdateResult: any;
      try {
        intakeUpdateResult = await supabase.from("paddy_intakes").update(intakeUpdatePayload).eq("id", pendingComplete.id);
        if (intakeUpdateResult.error) throw intakeUpdateResult.error;
      } catch (err: any) {
        // If the error is due to missing optional columns (batti_id / paddy_silo_id), retry without them
        const msg = (err && err.message) || "";
        if (msg.includes('does not exist') && (intakeUpdatePayload.batti_id || intakeUpdatePayload.paddy_silo_id)) {
          const fallbackPayload = { ...intakeUpdatePayload };
          delete fallbackPayload.batti_id;
          delete fallbackPayload.paddy_silo_id;
          const retry = await supabase.from("paddy_intakes").update(fallbackPayload).eq("id", pendingComplete.id);
          if (retry.error) throw retry.error;
        } else {
          throw err;
        }
      }

      // If a paddy silo was selected, add the physical quantity to that silo's inventory
      try {
        const isStoredDirect = pendingComplete?.paddy_batches?.storage_choice === "stored";
        const selectedSiloId = isStoredDirect ? completeForm.paddy_silo_id : (completeForm.paddy_silo_id || completeForm.start_location_id);
        if (!isStoredDirect && selectedSiloId) {
          const siloRes = await supabase.from("storage_places").select("quantity, capacity").eq("id", selectedSiloId).maybeSingle();
          if (siloRes.error) throw siloRes.error;
          const currentQty = Number(siloRes.data?.quantity ?? 0);
          const capacity = siloRes.data?.capacity;
          if (capacity != null && currentQty + physicalQty > Number(capacity)) {
            throw new Error("Selected paddy silo does not have enough remaining capacity to accept this unload");
          }
          const newQty = currentQty + physicalQty;
          const { error: updateSiloError } = await supabase.from("storage_places").update({
            quantity: newQty,
            activity_status: "holding",
            loaded_at: new Date().toISOString(),
            loading_qty_qtl: null,
            loading_started_at: null,
            loading_batti_id: null,
          }).eq("id", selectedSiloId);
          if (updateSiloError) throw updateSiloError;
        }
      } catch (err) {
        console.error("Failed to update silo quantity:", err);
        try { toast.error((err as any)?.message || "Failed to update silo inventory"); } catch(e){}
      }

      // If this intake was marked as Direct to Production (storage_choice === 'drying' or 'direct_production'),
      // auto-issue the freshly unloaded quantity to the Production Manager as an
      // input batch (paddy_issued_for_production). This mirrors the manual
      // 'Issue to Production Manager' flow but for the single batch.
      try {
        const batchStorageChoice = pendingComplete?.paddy_batches?.storage_choice;
        if (batchStorageChoice === "drying" || batchStorageChoice === "direct_production") {
          // get next auto-generated input batch name
          const { data: nextName, error: nextNameError } = await supabase.rpc("get_next_input_batch_name");
          if (nextNameError) throw nextNameError;
          const batchIssueName = typeof nextName === "string" && nextName.trim() ? nextName.trim() : "INPUT BATCH 1";

          // get current user email
          const { data: authUser, error: authError } = await supabase.auth.getUser();
          if (authError) throw authError;
          const currentEmail = authUser?.data?.user?.email ?? null;

          // update the paddy_batches remaining/status to reflect issuance
          const issuedQty = physicalQty;
          const { error: updateError } = await supabase.from("paddy_batches").update({
            remaining_qtl: Math.max(0, (batchUpdates.remaining_qtl || 0) - issuedQty),
            status: "in_production",
          }).eq("id", pendingComplete.batch_id);
          if (updateError) throw updateError;

          const { data: created, error: issueError } = await supabase.from("paddy_issued_for_production").insert({
            batch_id: pendingComplete.batch_id,
            issued_qty: issuedQty,
            issued_date: new Date().toISOString(),
            issue_name: batchIssueName,
            issued_by_email: currentEmail,
            issued_at: new Date().toISOString(),
            process: completeForm.process || "raw rice",
            auto_issued: true,
          }).select("id").single();
          if (issueError) throw issueError;

          const issuedId = created?.id ?? null;

          if (completeForm.paddy_silo_id && !isStoredDirect) {
            const now = new Date().toISOString();
            const { error: eventError } = await supabase.from("drying_events").insert({
              dryer_id: null,
              paddy_silo_id: null,
              unload_silo_id: completeForm.paddy_silo_id,
              qty: physicalQty,
              status: "issued_to_production",
              created_at: now,
              paddy_issued_for_production_id: issuedId,
            });
            if (eventError) throw eventError;
          }

          if (issuedId) {
            const { error: recordError } = await supabase.rpc("record_input_batch_event", {
              paddy_issued_id: issuedId,
              action: "issued_to_production",
              summary: `Issued to production: ${pendingComplete.paddy_batches?.batch_number} — ${ton(issuedQty)}`,
              details: {
                issue_name: batchIssueName,
                issued_qty: issuedQty,
                batch_id: pendingComplete.batch_id,
                batch_number: pendingComplete.paddy_batches?.batch_number,
              },
            });
            if (recordError) throw recordError;
          }
        }
      } catch (err) {
        // Don't block the unload completion UI if auto-issue fails; surface an error toast.
        console.error("auto-issue to production failed:", err);
        try { toast.error((err as any)?.message || "Auto-issue to production failed"); } catch(e){}
      }
      return pendingComplete;
      */
    },
    onSuccess: () => {
      toast.success(t("Unload completed and intake updated"));
      qc.invalidateQueries({ refetchType: "all" });
      // Ensure related views reload immediately
      try {
        qc.invalidateQueries({ queryKey: ["pending-unloads"] });
      } catch (e) {}
      try {
        qc.invalidateQueries({ queryKey: ["recent-intakes"] });
      } catch (e) {}
      try {
        qc.invalidateQueries({ queryKey: ["storage-places"] });
      } catch (e) {}
      try {
        qc.invalidateQueries({ queryKey: ["silos-storage-places"] });
      } catch (e) {}
      try {
        qc.invalidateQueries({ queryKey: ["storage-place", selectedSiloId] });
      } catch (e) {}
      try {
        qc.invalidateQueries({ queryKey: ["bag-sizes"] });
      } catch (e) {}
      const finishedId: string | undefined = pendingComplete?.id;
      if (finishedId) {
        setUnloadDrafts(({ [finishedId]: _done, ...rest }) => rest);
        if (findSavedDraft(unloadDraftKey(finishedId))) {
          saveDraftToMill.mutate({ key: unloadDraftKey(finishedId), data: null });
        }
      }
      setPendingComplete(null);
      setCompleteForm({
        bag_size: "",
        number_of_bags: "",
        lot_number: "",
        tare: "0",
        deduction: "0",
        deduction_pct: "0",
        process: "",
        remarks: "",
        batti_id: "",
        paddy_silo_id: "",
        start_location_id: "",
        storage_image_url: null,
        purchase_rate_qtl: "",
      });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const startUnload = useMutation({
    mutationFn: async (payload: {
      intakeId: string;
      lotNumber?: string;
      locationId?: string;
      battiId?: string;
      paddySiloId?: string;
      process: string;
    }) => {
      const process = payload.process.trim().toLowerCase();
      const startedAt = new Date().toISOString();
      const { data: intakeRecord, error: intakeRecordError } = await supabase
        .from("paddy_intakes")
        .select("gross_weight_qtl, batch_id, paddy_batches(storage_choice)")
        .eq("id", payload.intakeId)
        .maybeSingle();
      if (intakeRecordError) throw intakeRecordError;
      if (!intakeRecord?.batch_id) throw new Error(t("Intake batch was not found"));
      const requiresProcess = intakeRecord.paddy_batches?.storage_choice !== "stored";
      if (requiresProcess && !process) {
        throw new Error(t("Select the actual process before starting unload"));
      }

      if (payload.locationId) {
        const { data: location, error: locationReadError } = await supabase
          .from("storage_places")
          .select("quantity, capacity, loading_qty_qtl")
          .eq("id", payload.locationId)
          .maybeSingle();
        if (locationReadError) throw locationReadError;
        if (!location) throw new Error(t("Selected storage location was not found"));

        const requestedQuantity = Number(intakeRecord.gross_weight_qtl ?? 0);
        const currentQuantity = Number(location.quantity ?? 0);
        const reservedQuantity = Number(location.loading_qty_qtl ?? 0);
        if (
          location.capacity != null &&
          currentQuantity + reservedQuantity + requestedQuantity >
            Number(location.capacity) + 0.0001
        ) {
          const availableCapacity = Math.max(
            0,
            Number(location.capacity) - currentQuantity - reservedQuantity,
          );
          throw new Error(
            t("Only {availableCapacity} capacity available for this unload", { availableCapacity }),
          );
        }
      }
      const intakeUpdatePayload: any = {
        unload_started_at: startedAt,
      };
      if (payload.lotNumber !== undefined)
        intakeUpdatePayload.lot_number = payload.lotNumber.trim() || null;
      if (payload.battiId) intakeUpdatePayload.batti_id = payload.battiId;
      if (payload.paddySiloId) intakeUpdatePayload.paddy_silo_id = payload.paddySiloId;
      // Try updating; if DB lacks columns, retry without optional columns
      try {
        const res = await supabase
          .from("paddy_intakes")
          .update(intakeUpdatePayload)
          .eq("id", payload.intakeId)
          .select(
            "*, paddy_batches(batch_number, owner_name, owner_type, variety, process, storage_choice, status, govt_agency_id, location, id)",
          );
        if (res.error) throw res.error;
        const intake = res.data?.[0] ?? null;
        if (!intake?.batch_id) throw new Error(t("Intake batch was not found"));
        if (requiresProcess) {
          const { error: batchProcessError } = await supabase
            .from("paddy_batches")
            .update({ process })
            .eq("id", intake.batch_id);
          if (batchProcessError) throw batchProcessError;
        }
        if (payload.locationId) {
          const { error: locationError } = await supabase
            .from("storage_places")
            .update({
              activity_status: "loading",
              loading_started_at: startedAt,
              loading_qty_qtl: Number(intake?.gross_weight_qtl ?? 0),
              loading_batti_id: payload.battiId || null,
              ...(requiresProcess ? { loading_process: process } : {}),
              loading_variety: intake?.paddy_batches?.variety || null,
            })
            .eq("id", payload.locationId);
          if (locationError) throw locationError;
        }
        if (payload.locationId && intake?.batch_id) {
          const placeRes = await supabase
            .from("storage_places")
            .select("name")
            .eq("id", payload.locationId)
            .maybeSingle();
          if (placeRes.error) throw placeRes.error;
          const locationName = placeRes.data?.name || null;
          if (locationName) {
            const { error: batchUpdateError } = await supabase
              .from("paddy_batches")
              .update({ location: locationName })
              .eq("id", intake.batch_id);
            if (batchUpdateError) throw batchUpdateError;
            if (intake.paddy_batches) intake.paddy_batches.location = locationName;
          }
        }
        return intake;
      } catch (err: any) {
        const msg = (err && err.message) || "";
        if (
          msg.includes("does not exist") &&
          (intakeUpdatePayload.batti_id || intakeUpdatePayload.paddy_silo_id)
        ) {
          const fallback = { ...intakeUpdatePayload };
          delete fallback.batti_id;
          delete fallback.paddy_silo_id;
          const retry = await supabase
            .from("paddy_intakes")
            .update(fallback)
            .eq("id", payload.intakeId)
            .select(
              "*, paddy_batches(batch_number, owner_name, owner_type, variety, process, storage_choice, status, govt_agency_id, location, id)",
            );
          if (retry.error) throw retry.error;
          const intake = retry.data?.[0] ?? null;
          if (!intake?.batch_id) throw new Error(t("Intake batch was not found"));
          if (requiresProcess) {
            const { error: batchProcessError } = await supabase
              .from("paddy_batches")
              .update({ process })
              .eq("id", intake.batch_id);
            if (batchProcessError) throw batchProcessError;
          }
          if (payload.locationId) {
            const { error: locationError } = await supabase
              .from("storage_places")
              .update({
                activity_status: "loading",
                loading_started_at: startedAt,
                loading_qty_qtl: Number(intake?.gross_weight_qtl ?? 0),
                loading_batti_id: payload.battiId || null,
                ...(requiresProcess ? { loading_process: process } : {}),
                loading_variety: intake?.paddy_batches?.variety || null,
              })
              .eq("id", payload.locationId);
            if (locationError) throw locationError;
          }
          if (payload.locationId && intake?.batch_id) {
            const placeRes = await supabase
              .from("storage_places")
              .select("name")
              .eq("id", payload.locationId)
              .maybeSingle();
            if (placeRes.error) throw placeRes.error;
            const locationName = placeRes.data?.name || null;
            if (locationName) {
              const { error: batchUpdateError } = await supabase
                .from("paddy_batches")
                .update({ location: locationName })
                .eq("id", intake.batch_id);
              if (batchUpdateError) throw batchUpdateError;
              if (intake.paddy_batches) intake.paddy_batches.location = locationName;
            }
          }
          return intake;
        }
        throw err;
      }
    },
    onSuccess: (data, variables) => {
      toast.success(t("Unloading started"));
      const startedAt = new Date().toISOString();
      const updatedData = data || {
        id: variables.intakeId,
        unload_started_at: startedAt,
        batti_id: variables.battiId || null,
        paddy_silo_id: variables.paddySiloId || null,
      };
      setPendingComplete((prev: any) => ({ ...(prev || {}), ...updatedData }));
      qc.setQueryData(["pending-unloads"], (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((item: any) =>
          item.id === variables.intakeId ? { ...item, ...updatedData } : item,
        );
      });
      const selectedStoragePlaceId =
        variables.paddySiloId || variables.locationId || updatedData.paddy_silo_id;
      if (selectedStoragePlaceId) {
        const storagePatch = {
          activity_status: "loading",
          loading_started_at: startedAt,
          loading_qty_qtl: Number(updatedData.gross_weight_qtl ?? 0),
          loading_batti_id: variables.battiId || updatedData.batti_id || null,
        };
        for (const queryKey of [
          ["storage-places"],
          ["silos-storage-places"],
          ["storage-paddy-silos"],
          ["storage-paddy-silos-issue"],
          ["storage-places-mill"],
        ]) {
          qc.setQueryData(queryKey, (old: any) => {
            if (!Array.isArray(old)) return old;
            return old.map((place: any) =>
              String(place.id) === String(selectedStoragePlaceId)
                ? { ...place, ...storagePatch }
                : place,
            );
          });
        }
      }
      setCompleteForm((cf) => ({
        ...cf,
        process: variables.process,
        batti_id: updatedData.batti_id || cf.batti_id,
        paddy_silo_id: updatedData.paddy_silo_id || cf.paddy_silo_id,
      }));
      qc.invalidateQueries({ queryKey: ["pending-unloads"] });
      qc.invalidateQueries({ refetchType: "all" });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const [showLotWarningDialog, setShowLotWarningDialog] = useState(false);

  const handleCompleteUnload = () => {
    if (cannotCompleteDueToSiloCapacity) {
      toast.error(t("Selected silo does not have enough available capacity for this unload"));
      return;
    }
    if (!completeForm.lot_number.trim()) {
      setShowLotWarningDialog(true);
      return;
    }
    completeUnload.mutate();
  };

  const confirmLotWarning = () => {
    setShowLotWarningDialog(false);
    completeUnload.mutate();
  };

  return (
    <div className="max-w-6xl mx-auto">
      <PageHeader
        title={t("Paddy Intake")}
        description={t("Record incoming paddy — issue to unload first, then complete intake after unloading.")}
      />
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as "new" | "pending" | "recent")}
        className="space-y-4"
      >
        <TabsList className="h-auto sm:h-9 grid grid-cols-2 gap-2 px-2 sm:flex sm:flex-wrap sm:gap-2 sm:justify-start sm:px-0 mb-8 sm:mb-0">
          <TabsTrigger
            value="new"
            className="inline-flex items-center justify-center whitespace-nowrap rounded-md border border-border bg-background/50 px-3 py-1 text-sm font-medium ring-offset-background cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow text-center sm:text-left sm:flex-none"
          >
            {t("New Paddy Intake")}</TabsTrigger>
          <TabsTrigger
            value="pending"
            className="inline-flex items-center justify-center whitespace-nowrap rounded-md border border-border bg-background/50 px-3 py-1 text-sm font-medium ring-offset-background cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow text-center sm:text-left sm:flex-none"
          >
            {t("Pending Unloads")}</TabsTrigger>
          <TabsTrigger
            value="recent"
            className="col-span-2 justify-self-center inline-flex items-center justify-center whitespace-nowrap rounded-md border border-border bg-background/50 px-3 py-1 text-sm font-medium ring-offset-background cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow text-center sm:text-left sm:flex-none"
          >
            {t("Recent Intake")}</TabsTrigger>
        </TabsList>

        <div className="space-y-6">
          <TabsContent value="new" forceMount hidden={activeTab !== "new"} className="space-y-6">
            <Card className="p-6">
              <div className="space-y-4">
                {issueBoxes.map((box, index) => (
                  <div key={box.id} className="rounded-xl border border-border bg-muted/20 p-4">
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div className="text-base font-semibold">
                        {t("Issue to Unload")}{' '}{index === 0 ? "1" : index + 1}
                      </div>
                      {issueBoxes.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeIssueBox(box.id)}
                        >
                          {t("Remove")}</Button>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div className="grid sm:grid-cols-4 gap-2">
                        <div className="space-y-1">
                          <Label>{t("Date")}</Label>
                          <Input
                            type="date"
                            value={box.intake_date}
                            onChange={(e) =>
                              updateIssueBox(box.id, { intake_date: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1 relative">
                          <Label>{t("Truck Number")}</Label>
                          <Input
                            value={box.truck_number}
                            onChange={(e) => applyTruckNumberToBox(box.id, e.target.value)}
                            placeholder={t("MH-12-AB-1234")}
                          />
                          {getTruckNumberSuggestionsForBox(box).length > 0 && (
                            <div className="absolute z-20 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-lg">
                              {getTruckNumberSuggestionsForBox(box).map((row: any) => (
                                <button
                                  key={`${row.id}-truck-${row.truck_number}`}
                                  type="button"
                                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm hover:bg-muted"
                                  onClick={() => applyTruckNumberToBox(box.id, row.truck_number)}
                                >
                                  <span>{row.truck_number}</span>
                                  <span className="text-xs text-muted-foreground">
                                    {row.owner_name}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="space-y-1 relative">
                          <Label>{t("Truck Owner")}</Label>
                          <Input
                            value={box.truck_owner_name}
                            onChange={(e) =>
                              updateIssueBox(box.id, {
                                truck_owner_name: e.target.value,
                                truck_owner_party_id: "",
                              })
                            }
                            placeholder={t("Enter truck owner")}
                          />
                          {getTruckOwnerSuggestionsForBox(box).length > 0 && (
                            <div className="absolute z-20 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-lg">
                              {getTruckOwnerSuggestionsForBox(box).map((row: any) => (
                                <button
                                  key={`${row.id}-owner-${row.owner_name}`}
                                  type="button"
                                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm hover:bg-muted"
                                  onClick={() =>
                                    updateIssueBox(box.id, {
                                      truck_owner_name: row.owner_name,
                                      truck_owner_number: row.owner_number,
                                      truck_owner_party_id: row.id,
                                    })
                                  }
                                >
                                  <span>{row.owner_name}</span>
                                  <span className="text-xs text-muted-foreground">
                                    {row.truck_number}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label>{t("Truck Owner Number")}</Label>
                          <Input
                            type="tel"
                            inputMode="tel"
                            value={box.truck_owner_number}
                            onChange={(e) =>
                              updateIssueBox(box.id, {
                                truck_owner_number: sanitizePhoneInput(
                                  e.target.value,
                                  (parties ?? []).find(
                                    (p: any) => p.id === box.truck_owner_party_id,
                                  )?.phone || "",
                                ),
                              })
                            }
                            placeholder={t("Enter truck owner number")}
                            maxLength={10}
                          />
                        </div>
                      </div>

                      <div className="grid items-end sm:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label>{t("Owner Type")}</Label>
                          <Select
                            value={box.owner_type}
                            onValueChange={(v: any) => updateIssueBox(box.id, { owner_type: v })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="private">{t("Private")}</SelectItem>
                              <SelectItem value="government">{t("Government")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {box.owner_type !== "government" && (
                          <>
                            <div className="space-y-1 relative">
                              <div className="flex min-h-7 items-center justify-between gap-2">
                                <Label>{t("Owner Party")}</Label>
                                {(() => {
                                  const truckOwner = (box.truck_owner_name || "").trim();
                                  const same =
                                    !!truckOwner &&
                                    truckOwner.toLowerCase() ===
                                      (box.owner_name || "").trim().toLowerCase();
                                  return (
                                    <button
                                      type="button"
                                      disabled={!truckOwner}
                                      aria-pressed={same}
                                      onClick={() => copyTruckOwnerToOwner(box.id)}
                                      className={`h-7 shrink-0 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                                        same
                                          ? "border-emerald-500 bg-emerald-100 text-emerald-900"
                                          : "border-border bg-background hover:bg-muted"
                                      }`}
                                    >
                                      {t("Same as Truck Owner")}
                                    </button>
                                  );
                                })()}
                              </div>
                              <Input
                                value={box.owner_name}
                                onChange={(e) => applyOwnerNameToBox(box.id, e.target.value)}
                                placeholder={t("Type owner name")}
                              />
                              {getOwnerSuggestionsForBox(box).length > 0 && (
                                <div className="absolute z-20 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-lg">
                                  {getOwnerSuggestionsForBox(box).map((row: any) => (
                                    <button
                                      key={`${row.id}-party-${row.name}`}
                                      type="button"
                                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-sm hover:bg-muted"
                                      onClick={() => applyOwnerNameToBox(box.id, row.name)}
                                    >
                                      <span>{row.name}</span>
                                      <span className="text-xs text-muted-foreground">
                                        {row.phone || "No phone"}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div className="space-y-1">
                              <Label>{t("Owner Contact No")}</Label>
                              <Input
                                type="tel"
                                inputMode="tel"
                                value={box.owner_contact_no}
                                onChange={(e) =>
                                  updateIssueBox(box.id, {
                                    owner_contact_no: sanitizePhoneInput(
                                      e.target.value,
                                      (parties ?? []).find((p: any) => p.id === box.owner_party_id)
                                        ?.phone || "",
                                    ),
                                  })
                                }
                                placeholder={t("Phone")}
                                maxLength={10}
                              />
                            </div>
                          </>
                        )}
                        {box.owner_type === "government" && (
                          <>
                            <div className="space-y-1">
                              <Label>{t("Government Centre")}</Label>
                              <Select
                                value={box.govt_centre_id}
                                onValueChange={(v) => updateIssueBox(box.id, { govt_centre_id: v })}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder={t("Select government centre")} />
                                </SelectTrigger>
                                <SelectContent>
                                  {(agencies ?? [])
                                    .filter((a: any) => a.name?.startsWith("Paddy - "))
                                    .map((a: any) => (
                                      <SelectItem key={a.id} value={a.id}>
                                        {a.name.replace(/^Paddy - /, "")}
                                      </SelectItem>
                                    ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label>{t("Truck Sheet No")}</Label>
                              <Input
                                value={box.truck_sheet_number}
                                onChange={(e) =>
                                  updateIssueBox(box.id, { truck_sheet_number: e.target.value })
                                }
                                placeholder={t("Enter truck sheet number")}
                              />
                            </div>
                          </>
                        )}
                      </div>

                      <div className="grid items-end gap-2 sm:grid-cols-2">
                        <div className="relative space-y-1">
                          <Label htmlFor={`variety-${box.id}`}>{t("Variety")}</Label>
                          <Input
                            id={`variety-${box.id}`}
                            autoComplete="off"
                            value={box.variety}
                            onChange={(e) => updateIssueBox(box.id, { variety: e.target.value })}
                            onFocus={() => setVarietyFocusBoxId(box.id)}
                            onBlur={() => {
                              setVarietyFocusBoxId((id) => (id === box.id ? null : id));
                              const saved = canonicalVariety(knownVarieties, box.variety);
                              if (saved !== box.variety) updateIssueBox(box.id, { variety: saved });
                            }}
                          />
                          {varietyFocusBoxId === box.id &&
                            suggestVarieties(knownVarieties, box.variety).length > 0 && (
                              <div
                                role="listbox"
                                aria-label={t("Variety")}
                                className="absolute z-20 mt-1 w-full rounded-md border border-border bg-popover p-1 shadow-lg"
                              >
                                {suggestVarieties(knownVarieties, box.variety).map((name) => (
                                  <button
                                    key={name}
                                    type="button"
                                    role="option"
                                    aria-selected={false}
                                    className="flex min-h-10 w-full items-center rounded px-2 py-1 text-left text-sm hover:bg-muted"
                                    onPointerDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                      updateIssueBox(box.id, { variety: name });
                                      setVarietyFocusBoxId(null);
                                    }}
                                  >
                                    {name}
                                  </button>
                                ))}
                              </div>
                            )}
                        </div>
                        <div className="space-y-1">
                          <div className="flex min-h-7 items-center justify-between gap-2">
                            <Label>{t("Moisture %")}</Label>
                            <PercentChips
                              options={badgePresets.moisture_pct}
                              value={box.moisture}
                              onPick={(v) => updateIssueBox(box.id, { moisture: v })}
                            />
                          </div>
                          <Input
                            type="number"
                            step="0.01"
                            value={box.moisture}
                            onChange={(e) => updateIssueBox(box.id, { moisture: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex min-h-7 items-center justify-between gap-2">
                            <Label>{t("Deduction %")}</Label>
                            <PercentChips
                              options={badgePresets.deduction_pct}
                              value={box.deduction_pct}
                              onPick={(v) => updateIssueBox(box.id, { deduction_pct: v })}
                            />
                          </div>
                          <Input
                            type="number"
                            step="0.01"
                            value={box.deduction_pct}
                            onChange={(e) =>
                              updateIssueBox(box.id, { deduction_pct: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>{t("Rate / qtl")}</Label>
                          <Input
                            type="number"
                            step="0.01"
                            value={box.purchase_rate_qtl}
                            onChange={(e) =>
                              updateIssueBox(box.id, { purchase_rate_qtl: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label>{t("Storage Decision")}</Label>
                          <Select
                            value={box.storage_choice}
                            onValueChange={(v: any) =>
                              updateIssueBox(box.id, { storage_choice: v })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="stored">{t("Stored Directly")}</SelectItem>
                              <SelectItem value="drying">{t("Direct to Plant")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>{t("Gross Weight (qtl)")}</Label>
                          <Input
                            type="number"
                            step="0.001"
                            value={box.gross}
                            onChange={(e) => updateIssueBox(box.id, { gross: e.target.value })}
                            required
                          />
                        </div>
                        <QtlTonPair value={box.gross} label={t("Equivalent ton")} />
                      </div>

                      <div className="space-y-1 sm:col-span-4">
                        <Label>{t("Remarks")}</Label>
                        <Textarea
                          value={box.remarks}
                          onChange={(e) => updateIssueBox(box.id, { remarks: e.target.value })}
                        />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        size="lg"
                        variant="outline"
                        disabled={saveDraftToMill.isPending}
                        onClick={saveNewIntakeDraft}
                      >
                        {t("Save Draft")}
                      </Button>
                      <Button
                        type="button"
                        size="lg"
                        disabled={create.isPending}
                        onClick={() => create.mutate(box)}
                      >
                        {create.isPending ? "Saving..." : "Issue to Unload"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
            <div className="flex justify-end mt-3">
              <Button type="button" variant="outline" size="sm" onClick={addIssueBox}>
                {t("Add another truck")}</Button>
            </div>
          </TabsContent>

          <TabsContent value="pending" className="space-y-4">
            <Card className="p-5">
              {(pendingIntakes ?? []).map((item: any) => {
                const isOpen = pendingComplete?.id === item.id;
                const isStarted = Boolean(item.unload_started_at);
                const isStoredDirect = item.paddy_batches?.storage_choice === "stored";
                const hasStartInfo = Boolean(item.batti_id && item.paddy_silo_id);
                const openItem = () => {
                  if (pendingComplete?.id === item.id) {
                    setPendingComplete(item);
                    return;
                  }

                  setPendingComplete(item);
                  const selectedLocation =
                    (storagePlaces ?? []).find((s: any) => s.name === item.paddy_batches?.location)
                      ?.id || "";

                  const prefill = pendingUnloadPrefill({
                    grossTon: item.gross_weight_qtl,
                    tareTon: item.tare_weight_qtl,
                    deductionTon: item.deduction_qtl,
                    deductionPct: item.paddy_batches?.deduction_pct,
                  });

                  const isStoredDirect = item.paddy_batches?.storage_choice === "stored";
                  const prefillForm = {
                    bag_size: "",
                    number_of_bags: "",
                    lot_number: item.lot_number || "",
                    // Prefill tare/deduction from intake if already recorded so input is visible and editable
                    tare: String(prefill.tareQtl),
                    deduction: String(prefill.deductionQtl),
                    deduction_pct: String(prefill.deductionPct),
                    process:
                      item.paddy_batches?.process ||
                      item.paddy_batches?.paddy_issued_for_production?.[0]?.process ||
                      "",
                    remarks: item.remarks || "",
                    batti_id: isStoredDirect ? "" : item.batti_id || "",
                    paddy_silo_id: isStoredDirect ? "" : item.paddy_silo_id || "",
                    start_location_id: selectedLocation,
                    storage_image_url: item.paddy_batches?.storage_image_url || null,
                    // Rate typed in New Paddy Intake; may be blank.
                    purchase_rate_qtl:
                      item.purchase_rate_qtl != null ? String(item.purchase_rate_qtl) : "",
                  };
                  // Bring back what was typed before Hide / Cancel, or the draft saved for this truck.
                  const saved = findSavedDraft(unloadDraftKey(item.id));
                  const picked = pickUnloadForm<any>(
                    prefillForm,
                    unloadDrafts[item.id],
                    saved
                      ? { form: (saved.data as any)?.form, at: Date.parse(saved.updated_at) || 0 }
                      : null,
                    isStarted && !isStoredDirect
                      ? { batti_id: item.batti_id || "", paddy_silo_id: item.paddy_silo_id || "" }
                      : undefined,
                  );
                  setUnloadDrafts((drafts) => ({ ...drafts, [item.id]: picked }));
                  setCompleteForm(picked.form);
                };
                return (
                  <div key={item.id} className="rounded-lg border border-border p-3 mb-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          <span>{fmtDate(item.intake_date)}</span>
                          <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                            {t("Variety:")}{' '}{item.paddy_batches?.variety || "—"}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
                            {t("Lot")}{' '}{item.lot_number || "No Lot"}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                            {item.paddy_batches?.storage_choice === "drying" ||
                            item.paddy_batches?.storage_choice === "direct_production"
                              ? "Direct to Plant"
                              : "Stored Directly"}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span>{t("Owner Party:")}{' '}{item.paddy_batches?.owner_name || "—"}</span>
                          <span>{t("Vehicle:")}{' '}{item.truck_number || "—"}</span>
                          {isStoredDirect && (
                            <span>{t("Godown:")}{' '}{item.paddy_batches?.location || "—"}</span>
                          )}
                        </div>
                        {isStarted && (
                          <div className="mt-2 space-y-1">
                            <span className="inline-block bg-green-100 text-green-800 text-xs px-2 py-1 rounded">
                              {t("Started Unloading")}</span>
                            <div className="text-xs text-muted-foreground">
                              {t("Unload Started:")}{' '}{fmtDateTime(item.unload_started_at)}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("Unload Completed:")}{" "}
                              <span className="font-medium text-orange-600">{t("Pending")}</span>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {!isStarted && (
                          <Button
                            size="sm"
                            onClick={() => {
                              if (!isOpen) openItem();
                            }}
                          >
                            {isOpen ? "Restart" : "Start Unload"}
                          </Button>
                        )}
                        {isStarted && (
                          <Button
                            size="sm"
                            onClick={() => {
                              if (isOpen) {
                                setPendingComplete(null);
                                return;
                              }
                              openItem();
                            }}
                          >
                            {isOpen ? "Hide" : "Complete"}
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground mt-2">
                      {t("Gross")}{' '}{qtl(item.gross_weight_qtl)} {' '}{t("· Moisture")}{' '}{item.moisture_pct ?? "—"}%
                    </div>
                    {isOpen && (
                      <div className="rounded-lg border border-border p-4 mt-4 bg-background">
                        <div className="text-sm font-semibold mb-3">
                          {t("Complete Unload for")}{' '}{item.paddy_batches?.batch_number}
                        </div>
                        {!unloadStarted ? (
                          <div className="space-y-3">
                            {isStoredDirect ? (
                              <div className="grid sm:grid-cols-2 gap-3">
                                <div className="space-y-2">
                                  <div className="flex min-h-7 items-center justify-between gap-2">
<Label className="shrink-0 whitespace-nowrap">{t("Lot Number")}</Label>
{renderLotChips(true)}
</div>
                                  <Input
                                    value={completeForm.lot_number}
                                    onChange={(e) =>
                                      setCompleteForm({
                                        ...completeForm,
                                        lot_number: e.target.value,
                                      })
                                    }
                                    placeholder={t("Enter lot number")}
                                  />
                                </div>
                                <div className="space-y-2">
                                  <Label>{t("Select Godown")}</Label>
                                  <Select
                                    value={completeForm.start_location_id}
                                    onValueChange={(v: any) =>
                                      setCompleteForm({
                                        ...completeForm,
                                        start_location_id: v,
                                        paddy_silo_id: v,
                                      })
                                    }
                                  >
                                    <SelectTrigger>
                                      <SelectValue placeholder={t("Select godown location")} />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {(availableGodowns ?? []).map((g: any) => (
                                        <SelectItem key={g.id} value={g.id}>
                                          {g.name}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <Label>{t("Select Paddy Silo")}</Label>
                                <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
                                  {(storagePlaces ?? [])
                                    .filter((s: any) => s.type === "paddy_silo")
                                    .map((s: any) => {
                                      const capacity = Number(s.capacity ?? 0);
                                      const quantity = Number(s.quantity ?? 0);
                                      const available =
                                        capacity > 0 ? Math.max(0, capacity - quantity) : 0;
                                      const fillPercent =
                                        capacity > 0 ? Math.round((quantity / capacity) * 100) : 0;
                                      const siloEntries = buildPaddyEntries(
                                        String(s.id),
                                        siloIssued,
                                        siloDryingEvents,
                                      );
                                      const siloProcess = siloEntries[0]?.processStage || "—";
                                      const siloVariety = siloEntries[0]?.variety || "—";
                                      const latestUnloadedEvent =
                                        (paddySiloUnloadEvents ?? [])
                                          .filter(
                                            (event: any) =>
                                              String(event.unload_silo_id) === String(s.id),
                                          )
                                          .sort(
                                            (a: any, b: any) =>
                                              new Date(
                                                b.unloaded_at || b.created_at || 0,
                                              ).getTime() -
                                              new Date(
                                                a.unloaded_at || a.created_at || 0,
                                              ).getTime(),
                                          )[0] ?? null;
                                      const selected = completeForm.start_location_id === s.id;
                                      return (
                                        <StorageActivityCard
                                          key={s.id}
                                          id={String(s.id)}
                                          name={s.name}
                                          type="Paddy Silo"
                                          quantity={s.quantity || 0}
                                          capacity={s.capacity}
                                          processes={siloProcess !== "—" ? [siloProcess] : []}
                                          varieties={siloVariety !== "—" ? [siloVariety] : []}
                                          inventory={siloEntries}
                                          isSelected={selected}
                                          onClick={() => {
                                            if (
                                              !isStorageLocationHolding(
                                                s.activity_status,
                                                s.drying_status,
                                              )
                                            )
                                              return;
                                            setCompleteForm({
                                              ...completeForm,
                                              start_location_id: s.id,
                                            });
                                          }}
                                          viewMode="graphics"
                                          siloGraphicType="paddy_silo"
                                          activity={s.activity_status}
                                          loading_process={s.loading_process}
                                          loading_variety={s.loading_variety}
                                          loadedAtProp={s.loaded_at}
                                          loading_qty_qtl={s.loading_qty_qtl}
                                          drying_qty={s.drying_qty}
                                          drying_status={s.drying_status}
                                          unloading_qty={s.unloading_qty}
                                          loading_started_at={s.loading_started_at}
                                          loaded_at={s.loaded_at}
                                          drying_started_at={s.drying_started_at}
                                          drying_completed_at={s.drying_completed_at}
                                          unloaded_at={
                                            latestUnloadedEvent?.unloaded_at ??
                                            latestUnloadedEvent?.created_at ??
                                            null
                                          }
                                        />
                                      );
                                    })}
                                  {(storagePlaces ?? []).filter((s: any) => s.type === "paddy_silo")
                                    .length === 0 && (
                                    <div className="rounded-2xl border border-border bg-muted/20 p-4 text-sm text-muted-foreground">
                                      {t("No paddy silos available for selection.")}</div>
                                  )}
                                </div>
                              </div>
                            )}
                            {!isStoredDirect && (
                              <div className="grid sm:grid-cols-1 gap-3 mt-3">
                                <div className="space-y-2">
                                  <Label>{t("Select Batti (optional)")}</Label>
                                  <Select
                                    value={completeForm.batti_id}
                                    onValueChange={(v: any) =>
                                      setCompleteForm({ ...completeForm, batti_id: v })
                                    }
                                  >
                                    <SelectTrigger>
                                      <SelectValue placeholder={t("Select Batti")} />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {(storagePlaces ?? [])
                                        .filter((s: any) => s.type === "batti")
                                        .map((b: any) => (
                                          <SelectItem key={b.id} value={b.id}>
                                            {b.name}
                                          </SelectItem>
                                        ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                            )}
                            {!isStoredDirect && (
                              <div className="space-y-2 mt-3">
                                <Label>{t("Select Process")}</Label>
                                <Select
                                  value={completeForm.process}
                                  onValueChange={(value) =>
                                    setCompleteForm({ ...completeForm, process: value })
                                  }
                                >
                                  <SelectTrigger>
                                    <SelectValue placeholder={t("Select actual process")} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {intakeProcessOptions.map((option) => (
                                      <SelectItem key={option.value} value={option.value}>
                                        {option.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            <div className="grid sm:grid-cols-1 gap-3 mt-3">
                              <div className="flex items-end gap-2">
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    if (!completeForm.start_location_id) {
                                      toast.error(t("Select location"));
                                      return;
                                    }
                                    if (!isStoredDirect && !completeForm.process) {
                                      toast.error(t("Select the actual process"));
                                      return;
                                    }
                                    startUnload.mutate({
                                      intakeId: item.id,
                                      lotNumber: completeForm.lot_number,
                                      locationId: completeForm.start_location_id,
                                      paddySiloId: !isStoredDirect
                                        ? completeForm.start_location_id
                                        : undefined,
                                      battiId: !isStoredDirect
                                        ? completeForm.batti_id || undefined
                                        : undefined,
                                      process: completeForm.process,
                                    });
                                  }}
                                  disabled={startUnload.isPending}
                                >
                                  {startUnload.isPending ? "Starting..." : "Start Unloading"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={saveDraftToMill.isPending}
                                  onClick={() => saveUnloadDraft(item.id)}
                                >
                                  {t("Save Draft")}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setPendingComplete(null)}
                                >
                                  {t("Cancel")}</Button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          // Stored Directly: show compact unload form matching provided UI
                          <>
                            <div className="grid sm:grid-cols-2 gap-3">
                              <div className="space-y-2">
                                <div className="flex min-h-7 items-center justify-between gap-2">
<Label className="shrink-0 whitespace-nowrap">{t("Lot Number")}</Label>
{renderLotChips(false)}
</div>
                                <Input
                                  value={completeForm.lot_number}
                                  onChange={(e) =>
                                    setCompleteForm({ ...completeForm, lot_number: e.target.value })
                                  }
                                  placeholder={t("Enter lot number")}
                                />
                              </div>
                              <div className="space-y-2">
                                <div className="flex min-h-7 items-center justify-between gap-2">
                                  <Label className="shrink-0 whitespace-nowrap">{t("Bag Size")}</Label>
                                  <TextChips
                                    options={badgePresets.bag_size}
                                    isActive={(size) => sameBadgeText(completeForm.bag_size, size)}
                                    onPick={(size) => {
                                      setCompleteForm({ ...completeForm, bag_size: size });
                                      setBagSizeInputOpen(false);
                                    }}
                                  />
                                </div>
                                <div className="relative">
                                  <Input
                                    value={completeForm.bag_size}
                                    onChange={(e) => {
                                      setCompleteForm({
                                        ...completeForm,
                                        bag_size: e.target.value,
                                      });
                                      setBagSizeInputOpen(true);
                                    }}
                                    onFocus={() => setBagSizeInputOpen(true)}
                                    onBlur={() => setTimeout(() => setBagSizeInputOpen(false), 200)}
                                    placeholder={t("Enter or select bag size (e.g., 40kg, 50kg, 70kg)")}
                                    className="w-full"
                                  />
                                  {bagSizeInputOpen && previousBagSizes.length > 0 && (
                                    <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-border rounded-md shadow-lg z-50 max-h-40 overflow-y-auto">
                                      {previousBagSizes
                                        .filter((size) =>
                                          size
                                            .toLowerCase()
                                            .includes(completeForm.bag_size.toLowerCase()),
                                        )
                                        .map((size) => (
                                          <button
                                            key={size}
                                            type="button"
                                            onClick={() => {
                                              setCompleteForm({ ...completeForm, bag_size: size });
                                              setBagSizeInputOpen(false);
                                            }}
                                            className="w-full text-left px-3 py-2 hover:bg-muted hover:text-foreground text-sm border-b border-border last:border-b-0"
                                          >
                                            {size}
                                          </button>
                                        ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="grid sm:grid-cols-2 gap-3 mt-3">
                              <div className="space-y-2">
                                <Label>{t("Number of Bags")}</Label>
                                <Input
                                  type="number"
                                  step="1"
                                  value={completeForm.number_of_bags}
                                  onChange={(e) =>
                                    setCompleteForm({
                                      ...completeForm,
                                      number_of_bags: e.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>{t("Tare Weight (qtl)")}</Label>
                                <Input
                                  type="number"
                                  step="0.001"
                                  value={completeForm.tare}
                                  onChange={(e) => {
                                    const newTare = Number(e.target.value || 0);
                                    const grossQtl = pendingComplete
                                      ? Number(pendingComplete.gross_weight_qtl ?? 0) * 10
                                      : 0;
                                    const currentPct =
                                      pendingPhysicalQtl > 0
                                        ? (deductionQtl / pendingPhysicalQtl) * 100
                                        : 0;
                                    const newPendingPhysicalQtl = Math.max(0, grossQtl - newTare);
                                    const newDeduction = (currentPct / 100) * newPendingPhysicalQtl;
                                    setCompleteForm({
                                      ...completeForm,
                                      tare: e.target.value,
                                      deduction: newDeduction.toString(),
                                    });
                                  }}
                                />
                                <QtlTonPair value={completeForm.tare} label={t("Equivalent ton")} />
                              </div>
                            </div>

                            <div className="space-y-2 mt-3">
                              <Label>{t("Net Quantity (qtl)")}</Label>
                              <div className="h-10 rounded-md border bg-muted px-3 flex items-center font-mono tabular-nums">
                                {Number(pendingPhysicalQtl).toLocaleString(getIntlLocale(), {
                                  maximumFractionDigits: 2,
                                })}{" "}
                                {t("qtl")}</div>
                              <QtlTonPair value={pendingPhysicalQtl} label={t("Equivalent ton")} />
                            </div>

                            <div className="grid sm:grid-cols-2 gap-3 mt-2">
                              <div className="space-y-2">
                                <Label>{t("Deduction %")}</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step="0.01"
                                  value={completeForm.deduction_pct}
                                  onChange={(e) => {
                                    const pct = e.target.value;
                                    const pctNum = Number(pct || 0);
                                    const qty =
                                      pendingPhysicalQtl > 0
                                        ? (pctNum / 100) * pendingPhysicalQtl
                                        : 0;
                                    setCompleteForm({
                                      ...completeForm,
                                      deduction_pct: pct,
                                      deduction: qty.toString(),
                                    });
                                  }}
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>{t("Deduction Qty (qtl)")}</Label>
                                <Input
                                  type="number"
                                  step="0.001"
                                  value={completeForm.deduction}
                                  onChange={(e) => {
                                    const deduction = e.target.value;
                                    const pct =
                                      pendingPhysicalQtl > 0
                                        ? (
                                            (Number(deduction || 0) / pendingPhysicalQtl) *
                                            100
                                          ).toFixed(2)
                                        : "0";
                                    setCompleteForm({
                                      ...completeForm,
                                      deduction,
                                      deduction_pct: pct,
                                    });
                                  }}
                                />
                                <QtlTonPair value={completeForm.deduction} label={t("Equivalent ton")} />
                              </div>
                            </div>

                            <div className="space-y-2 mt-2">
                              <Label>
                                {t("Payable (for payment) — Net Payable After Deduction (qtl)")}</Label>
                              <div className="h-10 rounded-md border bg-muted px-3 flex items-center font-mono tabular-nums">
                                {Number(pendingPayableQtl).toLocaleString(getIntlLocale(), {
                                  maximumFractionDigits: 2,
                                })}{" "}
                                {t("qtl")}</div>
                              <QtlTonPair value={pendingPayableQtl} label={t("Equivalent ton")} />
                            </div>

                            <div className="grid grid-cols-2 gap-3 mt-3">
                              <div className="space-y-2">
                                <Label>{t("Rate / qtl")}</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  aria-label={t("Rate / qtl")}
                                  value={completeForm.purchase_rate_qtl ?? ""}
                                  onChange={(e) =>
                                    setCompleteForm({
                                      ...completeForm,
                                      purchase_rate_qtl: e.target.value,
                                    })
                                  }
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>{t("Amount (₹)")}</Label>
                                <div
                                  data-testid="unload-amount"
                                  className="h-10 rounded-md border bg-muted px-3 flex items-center font-mono tabular-nums"
                                >
                                  {(() => {
                                    const amount = unloadAmount(
                                      pendingPayableQtl,
                                      completeForm.purchase_rate_qtl,
                                    );
                                    return amount == null ? "—" : `₹${fmtAmount(amount, 2)}`;
                                  })()}
                                </div>
                              </div>
                            </div>

                            <div className="space-y-1 mt-3">
                              <GodownPhotoInput
                                value={completeForm.storage_image_url}
                                onChange={(p) =>
                                  setCompleteForm({ ...completeForm, storage_image_url: p })
                                }
                                label={t("Godown Storage Photo (optional) — upload or take a photo")}
                                folder="intake"
                              />
                            </div>

                            <div className="space-y-2 mt-3">
                              <Label>{t("Remarks")}</Label>
                              <Textarea
                                value={completeForm.remarks}
                                onChange={(e) =>
                                  setCompleteForm({ ...completeForm, remarks: e.target.value })
                                }
                              />
                            </div>

                            <div className="mt-3 flex gap-2">
                              <Button
                                size="sm"
                                onClick={handleCompleteUnload}
                                disabled={completeUnload.isPending}
                              >
                                {completeUnload.isPending ? "Saving..." : "Save Unload"}
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={saveDraftToMill.isPending}
                                onClick={() => saveUnloadDraft(item.id)}
                              >
                                {t("Save Draft")}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setPendingComplete(null)}
                              >
                                {t("Cancel")}</Button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {pendingIntakes.length === 0 && (
                <div className="text-sm text-muted-foreground">{t("No batches pending unload.")}</div>
              )}
            </Card>
          </TabsContent>

          {/* Recent tab content is rendered outside the Tabs component to avoid layout overlap with the tab bar */}
        </div>
      </Tabs>
      <div className={activeTab === "recent" ? "block px-2 sm:px-0" : "hidden"}>
        <h3 className="text-lg font-semibold mb-3">{t("Recent Intake")}</h3>
        <div className="space-y-4">
          {(recent ?? []).map((r: any) => {
            const status = r.unload_completed_at
              ? "Completed"
              : r.unload_started_at
                ? "In Progress"
                : "Pending";
            const statusClasses = r.unload_completed_at
              ? "bg-emerald-100 text-emerald-800 border-emerald-200"
              : r.unload_started_at
                ? "bg-amber-100 text-amber-900 border-amber-200"
                : "bg-slate-100 text-slate-900 border-slate-200";

            return (
              <div
                key={r.id}
                className="w-full overflow-hidden rounded-2xl border border-border bg-white shadow-sm"
              >
                <div className="hidden sm:flex sm:items-center sm:gap-4 sm:p-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-base font-semibold text-foreground truncate">
                      {r.paddy_batches?.batch_number || "—"}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-semibold tracking-[0.16em] text-slate-700">
                        {t("Variety:")}{' '}{r.paddy_batches?.variety || "—"}
                      </div>
                      <div className="rounded-2xl border border-sky-200 bg-sky-50 px-2 py-1 text-[10px] font-semibold tracking-[0.16em] text-sky-700">
                        {fmtDate(r.intake_date)}
                      </div>
                      <div className="rounded-2xl border border-rose-200 bg-rose-50/80 px-2 py-1 text-[10px] font-semibold tracking-[0.16em] text-rose-700">
                        {t("Lot")}{' '}{r.lot_number || "No Lot"}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <div className="rounded-2xl border border-violet-200 bg-violet-50 px-2 py-1 text-[10px] font-semibold tracking-[0.16em] text-violet-700">
                        {t("Owner:")}{' '}{r.paddy_batches?.owner_name || "—"}
                      </div>
                      <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-2 py-1 text-[10px] font-semibold tracking-[0.16em] text-amber-900">
                        {t("Vehicle:")}{' '}{r.truck_number || "—"}
                      </div>
                    </div>
                  </div>

                  <div className="grid min-w-[32rem] grid-cols-3 gap-3">
                    <div className="flex h-full min-h-[5.6rem] flex-col justify-center gap-1 rounded-xl border border-border/70 bg-muted/20 px-3">
                      <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                        {t("Issued to Unload")}</div>
                      <div className="text-sm font-semibold text-foreground truncate">
                        {r.created_at ? fmtDateTime(r.created_at) : "—"}
                      </div>
                    </div>

                    <div className="flex h-full min-h-[5.6rem] flex-col justify-center gap-1 rounded-xl border border-border/70 bg-muted/20 px-3">
                      <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                        {t("Unload Started")}</div>
                      <div className="text-sm font-semibold text-foreground truncate">
                        {r.unload_started_at ? fmtDateTime(r.unload_started_at) : "Pending"}
                      </div>
                    </div>

                    <div className="flex h-full min-h-[5.6rem] flex-col justify-center gap-1 rounded-xl border border-border/70 bg-muted/20 px-3">
                      <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                        {t("Unload Completed")}</div>
                      <div className="text-sm font-semibold text-foreground truncate">
                        {r.unload_completed_at ? fmtDateTime(r.unload_completed_at) : "Pending"}
                      </div>
                    </div>
                  </div>

                  <div className="ml-2 flex min-w-[8.5rem] flex-col items-end justify-center gap-2">
                    <div className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-900">
                      {qtl(r.net_quantity_qtl)}
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${statusClasses}`}
                    >
                      {status}
                    </span>
                  </div>
                </div>

                <div className="block sm:hidden p-3">
                  <div className="flex flex-col justify-between gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-2">
                        <div className="text-base font-semibold text-foreground break-words">
                          {r.paddy_batches?.batch_number || "—"}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <div className="rounded-2xl border border-sky-200 bg-sky-50 px-3 py-1 text-[10px] font-medium tracking-[0.16em] text-sky-700">
                            {fmtDate(r.intake_date)}
                          </div>
                          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-1 text-[10px] font-medium tracking-[0.16em] text-slate-700">
                            {t("Variety:")}{' '}{r.paddy_batches?.variety || "—"}
                          </div>
                          <div className="rounded-2xl border border-rose-200 bg-rose-50/80 px-3 py-1 text-[10px] font-medium tracking-[0.16em] text-rose-700">
                            {t("Lot")}{' '}{r.lot_number || "No Lot"}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <div className="rounded-2xl border border-purple-200 bg-purple-50 px-3 py-1 text-[10px] font-medium tracking-[0.16em] text-purple-700">
                            {t("Owner:")}{' '}{r.paddy_batches?.owner_name || "—"}
                          </div>
                          <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-3 py-1 text-[10px] font-medium tracking-[0.16em] text-amber-900">
                            {r.truck_number || "—"}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        <div className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-900">
                          {qtl(r.net_quantity_qtl)}
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${statusClasses}`}
                        >
                          {status}
                        </span>
                      </div>
                    </div>
                    <div className="grid gap-2">
                      <div className="rounded-2xl border border-border bg-muted/10 p-3">
                        <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                          {t("Issued to Unload")}</div>
                        <div className="mt-1 text-sm font-semibold text-foreground break-words">
                          {r.created_at ? fmtDateTime(r.created_at) : "—"}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-border bg-muted/10 p-3">
                        <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                          {t("Unload Started")}</div>
                        <div className="mt-1 text-sm font-semibold text-foreground break-words">
                          {r.unload_started_at ? fmtDateTime(r.unload_started_at) : "Pending"}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-border bg-muted/10 p-3">
                        <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">
                          {t("Unload Completed")}</div>
                        <div className="mt-1 text-sm font-semibold text-foreground break-words">
                          {r.unload_completed_at ? fmtDateTime(r.unload_completed_at) : "Pending"}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {(!recent || recent.length === 0) && (
            <p className="text-sm text-muted-foreground">{t("No intakes yet.")}</p>
          )}
        </div>
      </div>
      <AlertDialog open={showLotWarningDialog} onOpenChange={setShowLotWarningDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Missing Lot Number")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("This unload record does not have a lot number. You can continue, but it is recommended to enter a lot number for traceability.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                confirmLotWarning();
              }}
            >
              {t("Continue anyway")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
