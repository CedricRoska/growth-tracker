"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/** Base de calcul des colonnes de la page Posts : gagné sur la période, ou cumul depuis la publication. */
export function BasisToggle() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  const value = sp.get("basis") === "total" ? "total" : "gained";

  return (
    <Tabs
      value={value}
      onValueChange={(v) => {
        const next = new URLSearchParams(sp.toString());
        if (v === "total") next.set("basis", "total");
        else next.delete("basis");
        startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
      }}
      className={cn(pending && "opacity-70")}
    >
      <TabsList>
        <TabsTrigger value="gained" title="Métriques gagnées sur la période sélectionnée">
          Période
        </TabsTrigger>
        <TabsTrigger value="total" title="Cumul depuis la publication de chaque post">
          Cumul
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
