import { requireSession } from "@/auth";
import { BasisToggle } from "@/components/dashboard/basis-toggle";
import { Filters } from "@/components/dashboard/filters";
import { PostsAnalysisTable } from "@/components/dashboard/posts-analysis-table";
import { LastSync } from "@/components/layout/last-sync";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCompact, formatNumber, formatRate } from "@/lib/format";
import {
  boundsOf,
  getCreators,
  getTopPosts,
  MIN_VIEWS_FOR_RATES,
  parseFilters,
  POST_SORTS,
  postMetrics,
  postRates,
  type PostBasis,
  type PostSort,
  type SearchParams,
} from "@/lib/queries";

export const metadata = { title: "Posts" };

const TABLE_LIMIT = 150;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export default async function PostsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { workspaceId } = await requireSession();
  const sp = await searchParams;
  const filters = parseFilters(workspaceId, sp);
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined;
  const sort = POST_SORTS.includes(one("sort") as PostSort) ? (one("sort") as PostSort) : "views";
  const basis: PostBasis = one("basis") === "total" ? "total" : "gained";
  const dir: "asc" | "desc" = one("dir") === "asc" ? "asc" : "desc";

  const [allPosts, creators] = await Promise.all([getTopPosts(filters, { limit: 5000, sort, basis, dir }), getCreators(workspaceId)]);
  const posts = allPosts.slice(0, TABLE_LIMIT);
  const label = boundsOf(filters).label;

  // Repères : médianes sur l'ensemble des posts retenus (pas seulement les 150 affichés).
  const metrics = allPosts.map((p) => postMetrics(p, basis));
  const rated = metrics.map(postRates).filter((r): r is NonNullable<typeof r> => r != null);
  const tiktokRated = allPosts.filter((p) => p.account.platform === "TIKTOK").map((p) => postRates(postMetrics(p, basis))).filter((r): r is NonNullable<typeof r> => r != null);
  const stats = [
    { label: basis === "gained" ? "Posts actifs" : "Posts suivis", value: formatNumber(allPosts.length), hint: basis === "gained" ? `ayant gagné des vues ${label}` : "dans la sélection" },
    { label: "Vues médianes par post", value: formatCompact(median(metrics.map((m) => m.views)) ?? 0), hint: basis === "gained" ? `gagnées ${label}` : "cumulées" },
    { label: "Taux de like médian", value: rated.length ? formatRate(median(rated.map((r) => r.like)) ?? 0) : "–", hint: `posts à plus de ${formatNumber(MIN_VIEWS_FOR_RATES)} vues` },
    { label: "Taux de partage médian", value: tiktokRated.length ? formatRate(median(tiktokRated.map((r) => r.share)) ?? 0) : "–", hint: "TikTok uniquement" },
  ];

  // Paramètres conservés dans les liens de tri (tout sauf sort / dir).
  const keep = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === "sort" || k === "dir" || v == null) continue;
    keep.set(k, Array.isArray(v) ? v[0] : v);
  }

  return (
    <>
      <PageHeader title="Posts" description={basis === "gained" ? `Métriques gagnées ${label}` : "Cumuls depuis la publication"}>
        <Filters creators={creators} />
        <BasisToggle />
        <LastSync workspaceId={workspaceId} />
      </PageHeader>
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((s) => (
            <Card key={s.label} className="gap-1 py-4">
              <CardHeader className="pb-0">
                <CardDescription>{s.label}</CardDescription>
                <CardTitle className="text-2xl font-semibold tabular-nums tracking-tight">{s.value}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">{s.hint}</CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Analyse des posts</CardTitle>
            <CardDescription>
              Clique sur une colonne pour trier. Les ratios sont calculés sur la base « {basis === "gained" ? "période" : "cumul"} » et seulement au-delà de {formatNumber(MIN_VIEWS_FOR_RATES)} vues. Instagram ne fournit ni partages ni enregistrements.
              {allPosts.length > TABLE_LIMIT ? ` ${TABLE_LIMIT} premiers posts affichés sur ${allPosts.length}.` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <PostsAnalysisTable posts={posts} basis={basis} sort={sort} dir={dir} baseParams={keep.toString()} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
