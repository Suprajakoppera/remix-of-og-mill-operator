import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/language";
import {
  BADGE_GROUPS,
  BADGE_LIMIT,
  addBadge,
  badgeLabel,
  removeBadge,
  type BadgeGroup,
  type BadgeValue,
} from "@/lib/badge-presets";
import { BADGE_PRESETS_QUERY_KEY, useBadgePresets } from "@/lib/use-badge-presets";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "Settings — Rice Mill Ops" }] }),
  component: Settings,
});

function Settings() {
  const { t } = useLanguage();
  const presets = useBadgePresets();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Settings"
        description="Choose the one-tap badges shown beside entry boxes. Each box can have up to 4 badges, or none."
      />
      <h2 className="mb-3 text-lg font-semibold">{t("Quick badges")}</h2>
      <div className="grid gap-4">
        {BADGE_GROUPS.map((group) => (
          <BadgeGroupCard key={group.key} group={group} items={presets[group.key]} />
        ))}
      </div>
    </div>
  );
}

function BadgeGroupCard({ group, items }: { group: BadgeGroup; items: BadgeValue[] }) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const full = items.length >= BADGE_LIMIT;
  const isDefault =
    items.length === group.defaults.length &&
    group.defaults.every((value, index) => items[index] === value);

  const save = useMutation({
    mutationFn: async (next: BadgeValue[] | null) => {
      if (next === null) {
        const { error: failure } = await supabase
          .from("badge_presets")
          .delete()
          .eq("preset_key", group.key);
        if (failure) throw failure;
        return;
      }
      const { data: session } = await supabase.auth.getUser();
      const { data: saved, error: failure } = await supabase
        .from("badge_presets")
        .upsert({
          preset_key: group.key,
          items: next,
          updated_by: session.user?.id ?? null,
          updated_at: new Date().toISOString(),
        })
        .select("preset_key");
      if (failure) throw failure;
      if (!saved || saved.length === 0) throw new Error("not saved");
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: BADGE_PRESETS_QUERY_KEY });
      toast.success(t("Badges saved"));
    },
    onError: () => toast.error(t("Could not save the badges. Check that you have the Settings tab.")),
  });

  function add() {
    const result = addBadge(group.key, items, draft);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setDraft("");
    save.mutate(result.items);
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{t(group.title)}</h3>
          <p className="text-sm text-muted-foreground">
            {t("Shown in")}: {t(group.where)}
          </p>
        </div>
        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
          {items.length} / {BADGE_LIMIT}
        </span>
      </div>

      <ul className="mt-3 flex flex-wrap gap-2" aria-label={t(group.title)}>
        {items.map((value) => {
          const label = badgeLabel(group.key, value);
          return (
            <li
              key={String(value)}
              className="flex items-center rounded-full border border-border bg-muted pl-3 text-sm font-semibold"
            >
              {label}
              <button
                type="button"
                aria-label={`${t("Remove")} ${label}`}
                disabled={save.isPending}
                onClick={() => save.mutate(removeBadge(items, value))}
                className="ml-1 grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-destructive disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          );
        })}
        {items.length === 0 && (
          <li className="text-sm text-muted-foreground">
            {t("No badges — the box is filled by typing only.")}
          </li>
        )}
      </ul>

      <form
        className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          aria-label={`${t("New badge")}: ${t(group.title)}`}
          type={group.kind === "text" ? "text" : "number"}
          step="0.01"
          value={draft}
          disabled={full || save.isPending}
          placeholder={full ? t("Remove one to add another") : t("New badge")}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
        />
        <Button type="submit" className="thumb-bar" disabled={full || save.isPending || !draft.trim()}>
          {t("Add")}
        </Button>
      </form>
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t(error)}
        </p>
      )}

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mt-2 px-2"
        disabled={isDefault || save.isPending}
        onClick={() => {
          setError(null);
          save.mutate(null);
        }}
      >
        {t("Reset to defaults")} ({group.defaults.map((value) => badgeLabel(group.key, value)).join(", ")})
      </Button>
    </Card>
  );
}
