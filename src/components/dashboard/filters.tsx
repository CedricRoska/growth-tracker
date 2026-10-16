"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PERIODS, formatSelection, parseDayKey } from "@/lib/periods";
import { cn } from "@/lib/utils";

type Creator = { id: string; name: string };
type Item = { value: string; label: string };

const PLATFORM_ITEMS: Item[] = [
  { value: "all", label: "Toutes plateformes" },
  { value: "TIKTOK", label: "TikTok" },
  { value: "INSTAGRAM", label: "Instagram" },
];

const OWNERSHIP_ITEMS: Item[] = [
  { value: "all", label: "Tous les comptes" },
  { value: "OWNED", label: "Comptes internes" },
  { value: "CREATOR", label: "Créateurs" },
];

function FilterSelect({ items, value, onChange, width }: { items: Item[]; value: string; onChange: (v: string) => void; width: string }) {
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange(String(v))}>
      <SelectTrigger className={width}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((it) => (
          <SelectItem key={it.value} value={it.value}>
            {it.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type Props = { creators?: Creator[]; showOwnership?: boolean; showPlatform?: boolean; className?: string };

export function Filters({ creators = [], showOwnership = true, showPlatform = true, className }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(sp.toString());
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    // Changer la fenetre retire la selection de jour (elle pourrait sortir de la fenetre).
    if (key === "days") {
      next.delete("from");
      next.delete("to");
    }
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };
  const clearSelection = () => {
    const next = new URLSearchParams(sp.toString());
    next.delete("from");
    next.delete("to");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  const days = sp.get("days") ?? "7";
  const from = sp.get("from");
  const to = sp.get("to") ?? from;
  const selection = from && parseDayKey(from) ? { from, to: to && parseDayKey(to) ? to : from } : null;
  const creatorItems: Item[] = [{ value: "all", label: "Tous les créateurs" }, ...creators.map((c) => ({ value: c.id, label: c.name }))];

  return (
    <div className={cn("flex flex-wrap items-center gap-2", pending && "opacity-70", className)}>
      <Tabs value={days} onValueChange={(v) => set("days", String(v))}>
        <TabsList>
          {PERIODS.map((p) => (
            <TabsTrigger key={p} value={String(p)}>
              {p} j
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {selection && (
        <Button variant="secondary" size="sm" onClick={clearSelection} title="Retirer le filtre de jour" className="gap-1 pr-1.5">
          {formatSelection(selection, Number(days))}
          <X className="size-3.5" />
        </Button>
      )}

      {showPlatform && <FilterSelect items={PLATFORM_ITEMS} value={sp.get("platform") ?? "all"} onChange={(v) => set("platform", v)} width="w-[170px]" />}
      {showOwnership && <FilterSelect items={OWNERSHIP_ITEMS} value={sp.get("ownership") ?? "all"} onChange={(v) => set("ownership", v)} width="w-[170px]" />}
      {creators.length > 0 && <FilterSelect items={creatorItems} value={sp.get("creator") ?? "all"} onChange={(v) => set("creator", v)} width="w-[170px]" />}
    </div>
  );
}
