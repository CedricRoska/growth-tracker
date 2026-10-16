"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatCompact, formatDate } from "@/lib/format";
import type { Selection, SeriesPoint } from "@/lib/periods";
import { cn } from "@/lib/utils";

const config = {
  views: { label: "Vues", color: "var(--chart-1)" },
  likes: { label: "Likes", color: "var(--chart-2)" },
} satisfies ChartConfig;

type Props = {
  data: SeriesPoint[];
  metric?: "views" | "likes";
  /** Jour ou plage sélectionné(e) : surligné sur le graphique. */
  selection?: Selection | null;
  /** Si vrai, un clic sur un jour filtre la page (searchParams `from` / `to`). */
  interactive?: boolean;
};

/**
 * Clic sur un jour → filtre la page sur ce jour. Clic sur un autre jour → plage entre les deux.
 * Clic sur le jour déjà sélectionné seul → retire le filtre.
 */
export function ViewsChart({ data, metric = "views", selection = null, interactive = true }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();

  const select = (day: string | undefined) => {
    if (!interactive || !day) return;
    const next = new URLSearchParams(sp.toString());
    let from: string | null = day;
    let to: string | null = day;
    if (selection) {
      if (selection.from === selection.to && selection.from === day) {
        from = null;
        to = null;
      } else if (selection.from === selection.to) {
        from = selection.from < day ? selection.from : day;
        to = selection.from < day ? day : selection.from;
      }
    }
    if (from && to) {
      next.set("from", from);
      next.set("to", to);
    } else {
      next.delete("from");
      next.delete("to");
    }
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  return (
    <ChartContainer config={config} className={cn("h-[260px] w-full", interactive && "cursor-pointer", pending && "opacity-70")}>
      <AreaChart
        data={data}
        margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
        onClick={(state) => select(typeof state?.activeLabel === "string" ? state.activeLabel : undefined)}
      >
        <defs>
          <linearGradient id={`fill-${metric}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={`var(--color-${metric})`} stopOpacity={0.35} />
            <stop offset="95%" stopColor={`var(--color-${metric})`} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={28}
          tickFormatter={(v: string) => formatDate(v)}
        />
        <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => formatCompact(v)} />
        {selection && selection.from !== selection.to && (
          <ReferenceArea x1={selection.from} x2={selection.to} fill="var(--color-views)" fillOpacity={0.12} stroke="var(--color-views)" strokeOpacity={0.5} strokeDasharray="4 2" />
        )}
        {selection && selection.from === selection.to && (
          <ReferenceLine x={selection.from} stroke="var(--color-views)" strokeWidth={2} strokeDasharray="4 2" strokeOpacity={0.7} />
        )}
        <ChartTooltip
          cursor={interactive ? { stroke: "var(--color-views)", strokeWidth: 1 } : false}
          content={
            <ChartTooltipContent
              labelFormatter={(v) => `${formatDate(String(v), { weekday: "short", day: "2-digit", month: "long" })}${interactive ? " · cliquer pour filtrer" : ""}`}
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">{config[name as keyof typeof config]?.label ?? name}</span>
                  <span className="font-mono font-medium tabular-nums">{formatCompact(Number(value))}</span>
                </div>
              )}
            />
          }
        />
        <Area dataKey={metric} type="monotone" stroke={`var(--color-${metric})`} strokeWidth={2} fill={`url(#fill-${metric})`} activeDot={{ r: 5 }} />
      </AreaChart>
    </ChartContainer>
  );
}
