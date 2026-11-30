import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PlatformIcon } from "@/components/dashboard/platform-badge";
import { Thumb } from "@/components/dashboard/thumb";
import { formatCompact, formatDate, formatRate } from "@/lib/format";
import { postMetrics, postRates, postVelocity, type PostBasis, type PostRow, type PostSort } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Props = {
  posts: PostRow[];
  basis: PostBasis;
  sort: PostSort;
  dir: "asc" | "desc";
  /** Paramètres d'URL courants (filtres, période, base), sans sort / dir. */
  baseParams: string;
};

const COLUMNS: { key: PostSort; label: string; title: string; className?: string }[] = [
  { key: "views", label: "Vues", title: "Vues" },
  { key: "likes", label: "Likes", title: "Likes", className: "hidden sm:table-cell" },
  { key: "comments", label: "Comm.", title: "Commentaires", className: "hidden lg:table-cell" },
  { key: "shares", label: "Partages", title: "Partages (TikTok uniquement)", className: "hidden lg:table-cell" },
  { key: "saves", label: "Enreg.", title: "Enregistrements (TikTok uniquement)", className: "hidden xl:table-cell" },
  { key: "likeRate", label: "Likes %", title: "Likes / vues", className: "hidden md:table-cell" },
  { key: "commentRate", label: "Comm. %", title: "Commentaires / vues", className: "hidden xl:table-cell" },
  { key: "shareRate", label: "Partages %", title: "Partages / vues (TikTok)", className: "hidden md:table-cell" },
  { key: "saveRate", label: "Enreg. %", title: "Enregistrements / vues (TikTok)", className: "hidden xl:table-cell" },
  { key: "engagement", label: "Engag. %", title: "(likes + commentaires + partages + enregistrements) / vues", className: "hidden lg:table-cell" },
  { key: "velocity", label: "Vues / j", title: "Vues cumulées par jour depuis la publication", className: "hidden xl:table-cell" },
];

function SortHead({ col, sort, dir, baseParams, className }: { col: { key: PostSort; label: string; title: string }; sort: PostSort; dir: "asc" | "desc"; baseParams: string; className?: string }) {
  const active = sort === col.key;
  const nextDir = active && dir === "desc" ? "asc" : "desc";
  const Icon = active ? (dir === "desc" ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <TableHead className={cn("text-right", className)}>
      <Link
        href={`?${baseParams}&sort=${col.key}&dir=${nextDir}`}
        scroll={false}
        title={col.title}
        className={cn("inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground", active ? "text-foreground" : "text-muted-foreground")}
      >
        {col.label}
        <Icon className={cn("size-3", !active && "opacity-40")} />
      </Link>
    </TableHead>
  );
}

const pct = (v: number | undefined | null) => (v == null ? "–" : formatRate(v));
const num = "text-right tabular-nums";

/**
 * Tableau d'analyse des posts : toutes les métriques et les ratios, triables par colonne.
 * Les ratios ne sont affichés qu'au-delà de 1 000 vues ; Instagram ne fournit ni partages ni
 * enregistrements, les cellules correspondantes affichent « – ».
 */
export function PostsAnalysisTable({ posts, basis, sort, dir, baseParams }: Props) {
  if (posts.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">Aucun post ne correspond à ces critères.</p>;
  }
  const publishedActive = sort === "recent";
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">#</TableHead>
          <TableHead>Post</TableHead>
          <TableHead className="hidden md:table-cell">Compte</TableHead>
          <TableHead className="hidden sm:table-cell">
            <Link href={`?${baseParams}&sort=recent&dir=${publishedActive && dir === "desc" ? "asc" : "desc"}`} scroll={false} className={cn("inline-flex items-center gap-1 hover:text-foreground", publishedActive ? "text-foreground" : "text-muted-foreground")}>
              Publié {publishedActive ? dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
            </Link>
          </TableHead>
          {COLUMNS.map((c) => (
            <SortHead key={c.key} col={c} sort={sort} dir={dir} baseParams={baseParams} className={c.className} />
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {posts.map((p, i) => {
          const m = postMetrics(p, basis);
          const other = postMetrics(p, basis === "gained" ? "total" : "gained");
          const rates = postRates(m);
          const ig = p.account.platform === "INSTAGRAM";
          const cell = (key: PostSort, extra?: string) => cn(num, extra, sort === key && "bg-muted/40 font-medium");
          return (
            <TableRow key={p.id}>
              <TableCell className="text-muted-foreground tabular-nums">{i + 1}</TableCell>
              <TableCell className="max-w-[300px]">
                <a href={p.url} target="_blank" rel="noreferrer" className="group flex items-center gap-3">
                  <Thumb src={p.thumbnailUrl} platform={p.account.platform} />
                  <div className="min-w-0">
                    <p className="truncate text-sm group-hover:underline">{p.caption || "(sans légende)"}</p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <PlatformIcon platform={p.account.platform} className="size-3" />
                      <span className="md:hidden">@{p.account.handle}</span>
                      <span className="sm:hidden">· {formatDate(p.publishedAt)}</span>
                      <ExternalLink className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
                    </p>
                  </div>
                </a>
              </TableCell>
              <TableCell className="hidden md:table-cell">
                <Link href={`/accounts/${p.account.id}`} className="text-sm hover:underline">
                  @{p.account.handle}
                </Link>
                {p.account.creator && <p className="text-xs text-muted-foreground">{p.account.creator.name}</p>}
              </TableCell>
              <TableCell className={cn("hidden text-sm text-muted-foreground sm:table-cell", publishedActive && "bg-muted/40 text-foreground")}>{formatDate(p.publishedAt)}</TableCell>
              <TableCell className={cell("views")} title={`${basis === "gained" ? "Cumul" : "Gagné sur la période"} : ${formatCompact(other.views)}`}>
                {formatCompact(m.views)}
              </TableCell>
              <TableCell className={cell("likes", "hidden sm:table-cell")}>{formatCompact(m.likes)}</TableCell>
              <TableCell className={cell("comments", "hidden lg:table-cell")}>{formatCompact(m.comments)}</TableCell>
              <TableCell className={cell("shares", "hidden lg:table-cell")}>{ig ? "–" : formatCompact(m.shares)}</TableCell>
              <TableCell className={cell("saves", "hidden xl:table-cell")}>{ig ? "–" : formatCompact(m.saves)}</TableCell>
              <TableCell className={cell("likeRate", "hidden md:table-cell")}>{pct(rates?.like)}</TableCell>
              <TableCell className={cell("commentRate", "hidden xl:table-cell")}>{pct(rates?.comment)}</TableCell>
              <TableCell className={cell("shareRate", "hidden md:table-cell")}>{ig ? "–" : pct(rates?.share)}</TableCell>
              <TableCell className={cell("saveRate", "hidden xl:table-cell")}>{ig ? "–" : pct(rates?.save)}</TableCell>
              <TableCell className={cell("engagement", "hidden lg:table-cell")}>{pct(rates?.engagement)}</TableCell>
              <TableCell className={cell("velocity", "hidden xl:table-cell")}>{formatCompact(Math.round(postVelocity(p)))}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
