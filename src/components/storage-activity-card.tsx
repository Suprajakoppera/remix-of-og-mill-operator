import { SiloCard, type SiloCardProps } from "@/components/silo-card";
import {
  useStorageRecentActivity,
  type StorageRecentActivity,
} from "@/lib/storage-recent-activity";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { formatDurationHHMMSS } from "@/lib/format";
import { useLanguage } from "@/lib/language";

export function StorageActivityCard(
  props: SiloCardProps & { recentActivityOverride?: StorageRecentActivity | null },
) {
  const { t } = useLanguage();
  const { data: processHistory = [] } = useQuery({
    queryKey: ["storage-process-history", props.id],
    queryFn: async () =>
      (
        await supabase
          .from("process_cycle_history")
          .select("cycle_number, process_type, process_name, started_at, ended_at, lineage_key")
          .eq("physical_place_id", props.id)
          .order("cycle_number", { ascending: true })
          .order("started_at", { ascending: true })
      ).data ?? [],
    refetchInterval: 3000,
  });
  // Only the batch in the place right now counts: an empty place shows nothing, and
  // runs that belonged to an earlier batch in the same place are left out.
  const historyRows = processHistory as any[];
  const currentLineageKey = [...historyRows]
    .sort((x, y) => new Date(y.started_at || 0).getTime() - new Date(x.started_at || 0).getTime())[0]
    ?.lineage_key;
  const currentHistory =
    Number(props.quantity || 0) > 0
      ? historyRows.filter((row) => row.lineage_key === currentLineageKey)
      : [];
  const historyLabel = Array.from<[string, number]>(
    currentHistory.reduce((groups: Map<string, number>, row: any) => {
      const processName = row.process_type === "cooker" ? row.process_name || t("Steam") : t("Dry");
      const key = `${row.cycle_number}:${row.process_type}:${processName}`;
      const end = row.ended_at ? new Date(row.ended_at).getTime() : Date.now();
      const seconds = Math.max(0, Math.floor((end - new Date(row.started_at).getTime()) / 1000));
      groups.set(key, (groups.get(key) ?? 0) + seconds);
      return groups;
    }, new Map<string, number>()),
  )
    .sort(([a], [b]) => Number(a.split(":")[0]) - Number(b.split(":")[0]))
    .map(
      ([key, seconds]) =>
        `${key.split(":")[2]} ${key.split(":")[0]} — ${formatDurationHHMMSS(seconds)}`,
    )
    .join(" • ");
  const cardPropsWithHistory = {
    ...props,
    processDoneLabel: historyLabel || props.processDoneLabel,
  };
  const { data: activeLock } = useQuery({
    queryKey: ["storage-location-lock", props.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("storage_location_locks")
        .select("storage_place_id, workflow_type, state")
        .eq("storage_place_id", props.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    refetchInterval: 3000,
  });
  const cardProps = {
    ...cardPropsWithHistory,
    onClick: activeLock ? undefined : props.onClick,
  };
  if (Object.prototype.hasOwnProperty.call(props, "recentActivityOverride")) {
    return (
      <StorageActivityCardWithActivity
        {...cardProps}
        recentActivity={props.recentActivityOverride ?? null}
      />
    );
  }

  return <StorageActivityCardWithQuery {...cardProps} />;
}

function StorageActivityCardWithActivity(
  props: SiloCardProps & { recentActivity?: StorageRecentActivity | null },
) {
  const cardProps = { ...props };
  delete (cardProps as Record<string, unknown>).recentActivity;
  for (const key of [
    "loadedAtProp",
    "loading_started_at",
    "loaded_at",
    "drying_started_at",
    "drying_completed_at",
    "unloading_started_at",
    "unloaded_at",
    "activity_quantity",
    "recent_activity_label",
    "recent_activity_at",
  ]) {
    delete (cardProps as Record<string, unknown>)[key];
  }

  return <SiloCard {...cardProps} recentActivity={props.recentActivity ?? null} />;
}

function StorageActivityCardWithQuery(
  props: SiloCardProps & { recentActivityOverride?: StorageRecentActivity | null },
) {
  const { t } = useLanguage();
  const { activities, isPending } = useStorageRecentActivity([props.id]);
  const cardProps = { ...props };
  for (const key of [
    "loadedAtProp",
    "loading_started_at",
    "loaded_at",
    "drying_started_at",
    "drying_completed_at",
    "unloading_started_at",
    "unloaded_at",
    "activity_quantity",
    "recent_activity_label",
    "recent_activity_at",
  ]) {
    delete (cardProps as Record<string, unknown>)[key];
  }

  const storedActivity = activities[String(props.id)] ?? null;
  const fallbackActivity: StorageRecentActivity | null = storedActivity
    ? null
    : props.activity?.toLowerCase() === "loading" &&
        (props.loading_qty_qtl || props.loading_started_at || props.loaded_at)
      ? {
          eventType: "loading_started",
          label: t("Loading Started"),
          quantity: Number(props.loading_qty_qtl || props.quantity || 0),
          unit: "qtl",
          timestamp: String(
            props.loading_started_at || props.loaded_at || new Date().toISOString(),
          ),
          workflowType: "storage",
          workflowId: null,
          sourcePlaceId: null,
          destinationPlaceId: props.id,
          sourceName: props.movement_source_name ?? null,
          destinationName: props.name,
          metadata: {
            process: props.loading_process,
            variety: props.loading_variety,
          },
        }
      : props.loaded_at ||
          (Number(props.quantity || 0) > 0 && props.activity?.toLowerCase() === "holding")
        ? {
            eventType: "loaded",
            label: t("Loaded"),
            quantity: Number(props.quantity || 0),
            unit: "qtl",
            timestamp: String(props.loaded_at || new Date().toISOString()),
            workflowType: "storage",
            workflowId: null,
            sourcePlaceId: null,
            destinationPlaceId: props.id,
            sourceName: props.movement_source_name ?? null,
            destinationName: props.name,
            metadata: {
              process: props.loading_process,
              variety: props.loading_variety,
            },
          }
        : null;

  return (
    <SiloCard
      {...cardProps}
      recentActivity={props.recentActivityOverride ?? storedActivity ?? (isPending ? null : fallbackActivity)}
    />
  );
}
