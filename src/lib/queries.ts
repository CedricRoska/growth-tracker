import { prisma } from "@/lib/prisma";
import { Prisma, type Ownership, type Platform } from "@/generated/prisma/client";
import { PERIODS, computeBounds, dayKey, parseDayKey, type Bounds, type Period, type Selection, type SeriesPoint } from "@/lib/periods";
import { buildSegments, dailySeries, roundMetrics, sumBy, sumSegments, ZERO, type Metrics, type Segment, type SnapshotRow } from "@/lib/accrual";

export { PERIODS, type Period, type SeriesPoint, type Selection, type Bounds };

export type Filters = {
  workspaceId: string;
  days: Period;
  /** Sélection d'un jour ou d'une plage (clés YYYY-MM-DD, heure de Paris), depuis le graphique. */
  from?: string;
  to?: string;
  platform?: Platform;
  ownership?: Ownership;
  creatorId?: string;
  accountId?: string;
};

const DAY = 86_400_000;

export type SearchParams = Record<string, string | string[] | undefined>;

export function parseFilters(workspaceId: string, sp: SearchParams): Filters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined;
  const daysRaw = Number(one("days"));
  const days = (PERIODS.includes(daysRaw as Period) ? daysRaw : 7) as Period;
  const platform = one("platform");
  const ownership = one("ownership");
  const from = parseDayKey(one("from")) ? one("from") : undefined;
  const to = parseDayKey(one("to")) ? one("to") : from;
  return {
    workspaceId,
    days,
    from,
    to,
    platform: platform === "TIKTOK" || platform === "INSTAGRAM" ? platform : undefined,
    ownership: ownership === "OWNED" || ownership === "CREATOR" ? ownership : undefined,
    creatorId: one("creator") || undefined,
  };
}

/** Bornes de calcul (plage sélectionnée ou `days` derniers jours) et fenêtre du graphique. */
export function boundsOf(f: Filters): Bounds {
  return computeBounds(f.days, f.from, f.to);
}

function accountWhere(f: Filters): Prisma.AccountWhereInput {
  return {
    workspaceId: f.workspaceId,
    ...(f.platform ? { platform: f.platform } : {}),
    ...(f.ownership ? { ownership: f.ownership } : {}),
    ...(f.creatorId ? { creatorId: f.creatorId } : {}),
    ...(f.accountId ? { id: f.accountId } : {}),
  };
}

// ---------------------------------------------------------------------------
// Chargement des photos de compteurs → segments de gain (voir src/lib/accrual.ts)
// ---------------------------------------------------------------------------

type Loaded = {
  segments: Segment[];
  posts: { id: string; accountId: string; publishedAt: Date }[];
  /** Dates de rafraîchissement par compte, triées. */
  syncTimes: Map<string, number[]>;
  /** Nombre de rafraîchissements distincts (heures distinctes) dans [start, now]. */
  syncsInPeriod: number;
};

/**
 * Charge les posts des comptes filtrés, leurs photos depuis `since` plus, pour chaque post,
 * la dernière photo antérieure (base de calcul), et construit les segments de gain.
 */
async function loadSegments(f: Filters, since: Date, start: Date): Promise<Loaded> {
  const where = accountWhere(f);
  const [posts, accountSnaps] = await Promise.all([
    prisma.post.findMany({ where: { account: where }, select: { id: true, accountId: true, publishedAt: true } }),
    prisma.accountSnapshot.findMany({ where: { account: where }, orderBy: { capturedAt: "asc" }, select: { accountId: true, capturedAt: true } }),
  ]);
  const syncTimes = new Map<string, number[]>();
  const periodSyncs = new Set<number>();
  for (const s of accountSnaps) {
    const t = s.capturedAt.getTime();
    const list = syncTimes.get(s.accountId);
    if (list) list.push(t);
    else syncTimes.set(s.accountId, [t]);
    if (t >= start.getTime()) periodSyncs.add(Math.floor(t / 3_600_000)); // un rafraîchissement = une heure distincte
  }
  if (posts.length === 0) return { segments: [], posts, syncTimes, syncsInPeriod: periodSyncs.size };

  const ids = posts.map((p) => p.id);
  const select = { postId: true, capturedAt: true, views: true, likes: true, comments: true, shares: true, saves: true } as const;
  const [recent, baseline] = await Promise.all([
    prisma.postSnapshot.findMany({ where: { postId: { in: ids }, capturedAt: { gte: since } }, select }),
    prisma.$queryRaw<SnapshotRow[]>`
      SELECT DISTINCT ON ("postId") "postId", "capturedAt", "views", "likes", "comments", "shares", "saves"
      FROM "PostSnapshot"
      WHERE "postId" IN (${Prisma.join(ids)}) AND "capturedAt" < ${since}
      ORDER BY "postId", "capturedAt" DESC`,
  ]);
  const segments = buildSegments(posts, [...baseline, ...recent], syncTimes);
  return { segments, posts, syncTimes, syncsInPeriod: periodSyncs.size };
}

// ---------------------------------------------------------------------------
// Followers : dernier état connu par compte (interpolé entre deux photos)
// ---------------------------------------------------------------------------

type FollowerSnap = { accountId: string; capturedAt: Date; followers: number };

/**
 * Followers de chaque compte à l'instant `at`, interpolés entre deux photos. Si le compte
 * n'était pas encore suivi à cette date, on prend sa première photo : la croissance est
 * alors « depuis le début du suivi », cohérent avec le calcul des vues gagnées.
 */
function followersAt(snaps: FollowerSnap[], at: Date) {
  const t = at.getTime();
  const before = new Map<string, FollowerSnap>();
  const after = new Map<string, FollowerSnap>();
  for (const s of snaps) {
    if (s.capturedAt.getTime() <= t) before.set(s.accountId, s);
    else if (!after.has(s.accountId)) after.set(s.accountId, s);
  }
  const byAccount = new Map<string, number>();
  for (const [accountId, b] of before) {
    const a = after.get(accountId);
    let value = b.followers;
    if (a) {
      const span = a.capturedAt.getTime() - b.capturedAt.getTime();
      const ratio = span > 0 ? (t - b.capturedAt.getTime()) / span : 0;
      value = Math.round(b.followers + (a.followers - b.followers) * ratio);
    }
    byAccount.set(accountId, value);
  }
  for (const [accountId, a] of after) if (!byAccount.has(accountId)) byAccount.set(accountId, a.followers);
  return byAccount;
}

function sumMap(m: Map<string, number>) {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

// ---------------------------------------------------------------------------
// Vue d'ensemble
// ---------------------------------------------------------------------------

/**
 * Métriques « sur la période » = vues / likes GAGNÉS pendant la période, quel que soit l'âge
 * des posts (méthode viral.app). Nécessite au moins deux rafraîchissements dans la période
 * pour être précis ; `syncsInPeriod` permet de l'indiquer à l'utilisateur.
 */
export type Overview = {
  period: Period;
  /** « sur 7 j », « le 7 oct. », « du 5 au 7 oct. » */
  label: string;
  selection: Selection | null;
  lengthDays: number;
  views: number;
  viewsPrev: number;
  likes: number;
  likesPrev: number;
  followers: number;
  /** Followers gagnés sur la période (depuis le début du suivi si plus récent). null sans aucune photo. */
  followersGained: number | null;
  followersGainedPrev: number | null;
  postsPublished: number;
  postsPublishedPrev: number;
  totalViews: number;
  totalLikes: number;
  totalPosts: number;
  accounts: number;
  syncsInPeriod: number;
  /** Vues / likes gagnés chaque jour. */
  series: SeriesPoint[];
};

export async function getOverview(f: Filters): Promise<Overview> {
  const b = boundsOf(f);
  const { start, end: now, prevStart } = b;
  const where = accountWhere(f);
  const since = new Date(Math.min(prevStart.getTime(), b.windowStart.getTime()) - DAY);

  const [loaded, postsPublished, postsPublishedPrev, followerSnaps, accountsList, totals] = await Promise.all([
    loadSegments(f, since, start),
    prisma.post.count({ where: { account: where, publishedAt: { gte: start, lt: now } } }),
    prisma.post.count({ where: { account: where, publishedAt: { gte: prevStart, lt: start } } }),
    prisma.accountSnapshot.findMany({ where: { account: where }, orderBy: { capturedAt: "asc" }, select: { accountId: true, capturedAt: true, followers: true } }),
    prisma.account.findMany({ where, select: { id: true, followers: true } }),
    prisma.post.aggregate({ where: { account: where }, _sum: { views: true, likes: true }, _count: { _all: true } }),
  ]);

  const cur = roundMetrics(sumSegments(loaded.segments, start.getTime(), now.getTime()));
  const prev = roundMetrics(sumSegments(loaded.segments, prevStart.getTime(), start.getTime()));
  const followers = accountsList.reduce((s, a) => s + a.followers, 0);
  const atStart = followersAt(followerSnaps, start);
  const atEnd = followersAt(followerSnaps, now);
  const atPrevStart = followersAt(followerSnaps, prevStart);
  const hasHistory = followerSnaps.length > 0;
  // Borné à la fin de la plage : pour une journée passée, on ne compte pas jusqu'à aujourd'hui.
  const followersGained = hasHistory ? sumMap(atEnd) - sumMap(atStart) : null;
  // Période précédente : comptes déjà suivis avant son début uniquement, sinon la comparaison n'a pas de sens.
  const trackedBefore = followerSnaps.filter((s) => s.capturedAt.getTime() <= prevStart.getTime()).length > 0;
  const followersGainedPrev = trackedBefore ? sumMap(atStart) - sumMap(atPrevStart) : null;
  const sel = b.selection;
  const series = dailySeries(loaded.segments, b.dayStarts, (t) => dayKey(new Date(t))).map((p) => ({
    ...p,
    followers,
    selected: sel ? p.date >= sel.from && p.date <= sel.to : false,
  }));

  return {
    period: f.days,
    label: b.label,
    selection: sel,
    lengthDays: b.lengthDays,
    views: cur.views,
    viewsPrev: prev.views,
    likes: cur.likes,
    likesPrev: prev.likes,
    followers,
    followersGained,
    followersGainedPrev,
    postsPublished,
    postsPublishedPrev,
    totalViews: totals._sum.views ?? 0,
    totalLikes: totals._sum.likes ?? 0,
    totalPosts: totals._count._all,
    accounts: accountsList.length,
    syncsInPeriod: loaded.syncsInPeriod,
    series,
  };
}

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------

export type AccountRow = {
  id: string;
  platform: Platform;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  ownership: Ownership;
  creator: { id: string; name: string } | null;
  followers: number;
  /** Followers gagnés sur la période (depuis le début du suivi si plus récent). null sans aucune photo. */
  followersGained: number | null;
  /** Gagné sur la période. */
  viewsInPeriod: number;
  likesInPeriod: number;
  postsInPeriod: number;
  /** Cumuls. */
  totalViews: number;
  totalLikes: number;
  totalPosts: number;
  syncStatus: string;
  syncError: string | null;
  lastSyncedAt: Date | null;
  isActive: boolean;
};

export async function getAccountsLeaderboard(f: Filters): Promise<AccountRow[]> {
  const { start, end: now } = boundsOf(f);
  const where = accountWhere(f);
  const [accounts, loaded, followerSnaps, postCounts, totals] = await Promise.all([
    prisma.account.findMany({ where, include: { creator: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    loadSegments(f, new Date(start.getTime() - DAY), start),
    prisma.accountSnapshot.findMany({ where: { account: where }, orderBy: { capturedAt: "asc" }, select: { accountId: true, capturedAt: true, followers: true } }),
    prisma.post.groupBy({ by: ["accountId"], where: { account: where, publishedAt: { gte: start, lt: now } }, _count: { _all: true } }),
    prisma.post.groupBy({ by: ["accountId"], where: { account: where }, _sum: { views: true, likes: true }, _count: { _all: true } }),
  ]);
  const gained = sumBy(loaded.segments, "accountId", start.getTime(), now.getTime());
  const base = followersAt(followerSnaps, start);
  const atEnd = followersAt(followerSnaps, now);
  const counts = new Map(postCounts.map((c) => [c.accountId, c._count._all]));
  const totalsBy = new Map(totals.map((c) => [c.accountId, c]));
  return accounts
    .map((a) => {
      const g = gained.get(a.id) ?? ZERO;
      const b = base.get(a.id);
      const e = atEnd.get(a.id) ?? a.followers;
      const t = totalsBy.get(a.id);
      return {
        id: a.id,
        platform: a.platform,
        handle: a.handle,
        displayName: a.displayName,
        avatarUrl: a.avatarUrl,
        profileUrl: a.profileUrl,
        ownership: a.ownership,
        creator: a.creator,
        followers: a.followers,
        followersGained: b != null ? e - b : null,
        viewsInPeriod: Math.round(g.views),
        likesInPeriod: Math.round(g.likes),
        postsInPeriod: counts.get(a.id) ?? 0,
        totalViews: t?._sum.views ?? 0,
        totalLikes: t?._sum.likes ?? 0,
        totalPosts: t?._count._all ?? 0,
        syncStatus: a.syncStatus,
        syncError: a.syncError,
        lastSyncedAt: a.lastSyncedAt,
        isActive: a.isActive,
      };
    })
    .sort((x, y) => y.viewsInPeriod - x.viewsInPeriod);
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------

export type PostRow = {
  id: string;
  url: string;
  caption: string | null;
  thumbnailUrl: string | null;
  publishedAt: Date;
  /** Compteurs actuels (cumul depuis la publication). */
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  /** Gagné sur la période. */
  gained: Metrics;
  account: {
    id: string;
    handle: string;
    platform: Platform;
    avatarUrl: string | null;
    ownership: Ownership;
    creator: { name: string } | null;
  };
};

export type PostSort =
  | "views"
  | "likes"
  | "comments"
  | "shares"
  | "saves"
  | "likeRate"
  | "commentRate"
  | "shareRate"
  | "saveRate"
  | "engagement"
  | "velocity"
  | "recent";
export const POST_SORTS: PostSort[] = ["views", "likes", "comments", "shares", "saves", "likeRate", "commentRate", "shareRate", "saveRate", "engagement", "velocity", "recent"];

/** Base de calcul des colonnes : gagné sur la période, ou cumul depuis la publication. */
export type PostBasis = "gained" | "total";

/** En dessous de ce nombre de vues, les ratios ne veulent rien dire : on ne les affiche ni ne les trie. */
export const MIN_VIEWS_FOR_RATES = 1000;

export type PostRates = { like: number; comment: number; share: number; save: number; engagement: number };

export function postMetrics(row: PostRow, basis: PostBasis): Metrics {
  return basis === "gained" ? row.gained : { views: row.views, likes: row.likes, comments: row.comments, shares: row.shares, saves: row.saves };
}

/** Ratios par rapport aux vues ; null si pas assez de vues. */
export function postRates(m: Metrics): PostRates | null {
  if (m.views < MIN_VIEWS_FOR_RATES) return null;
  return {
    like: m.likes / m.views,
    comment: m.comments / m.views,
    share: m.shares / m.views,
    save: m.saves / m.views,
    engagement: (m.likes + m.comments + m.shares + m.saves) / m.views,
  };
}

/** Vues cumulées par jour depuis la publication (au moins 1 jour). */
export function postVelocity(row: PostRow, now = Date.now()): number {
  const ageDays = Math.max(1, (now - row.publishedAt.getTime()) / DAY);
  return row.views / ageDays;
}

function sortValue(row: PostRow, sort: PostSort, basis: PostBasis): number | null {
  const m = postMetrics(row, basis);
  const rates = postRates(m);
  switch (sort) {
    case "views":
      return m.views;
    case "likes":
      return m.likes;
    case "comments":
      return m.comments;
    case "shares":
      return m.shares;
    case "saves":
      return m.saves;
    case "likeRate":
      return rates?.like ?? null;
    case "commentRate":
      return rates?.comment ?? null;
    case "shareRate":
      return rates?.share ?? null;
    case "saveRate":
      return rates?.save ?? null;
    case "engagement":
      return rates?.engagement ?? null;
    case "velocity":
      return postVelocity(row);
    case "recent":
      return row.publishedAt.getTime();
  }
}

export type TopPostsOptions = {
  limit?: number;
  sort?: PostSort;
  basis?: PostBasis;
  dir?: "asc" | "desc";
};

/**
 * Posts des comptes filtrés, classés selon `sort` sur la base `basis` (gagné sur la période
 * par défaut). Sur la base « gagné », seuls les posts ayant bougé sur la période apparaissent
 * (sauf tri « récents ») ; les tris par ratio ignorent les posts sous MIN_VIEWS_FOR_RATES.
 */
export async function getTopPosts(f: Filters, opts: TopPostsOptions = {}): Promise<PostRow[]> {
  const { limit = 10, sort = "views", basis = "gained", dir = "desc" } = opts;
  const { start, end: now } = boundsOf(f);
  const [loaded, posts] = await Promise.all([
    loadSegments(f, new Date(start.getTime() - DAY), start),
    prisma.post.findMany({
      where: { account: accountWhere(f) },
      include: { account: { select: { id: true, handle: true, platform: true, avatarUrl: true, ownership: true, creator: { select: { name: true } } } } },
    }),
  ]);
  const gainedBy = sumBy(loaded.segments, "postId", start.getTime(), now.getTime());
  const rows: PostRow[] = posts.map((p) => ({ ...p, gained: roundMetrics(gainedBy.get(p.id) ?? ZERO) }));
  const keep = (r: PostRow) => sort === "recent" || basis === "total" || r.gained.views > 0;
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .filter(keep)
    .map((r) => ({ r, v: sortValue(r, sort, basis) }))
    .filter((x) => x.v != null)
    .sort((a, b) => sign * ((a.v as number) - (b.v as number)))
    .map((x) => x.r)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Créateurs
// ---------------------------------------------------------------------------

export type CreatorRow = {
  id: string | null;
  name: string;
  ownership: Ownership;
  accounts: number;
  followers: number;
  followersGained: number;
  viewsInPeriod: number;
  likesInPeriod: number;
  postsInPeriod: number;
  totalViews: number;
  platforms: Platform[];
};

/** Classement par créateur (les comptes internes sont regroupés sous le nom du workspace). */
export async function getCreatorsLeaderboard(f: Filters, workspaceName: string): Promise<CreatorRow[]> {
  const rows = await getAccountsLeaderboard(f);
  const groups = new Map<string, CreatorRow>();
  for (const r of rows) {
    const key = r.ownership === "OWNED" ? "__owned" : (r.creator?.id ?? "__unassigned");
    const g = groups.get(key) ?? {
      id: r.ownership === "OWNED" ? null : (r.creator?.id ?? null),
      name: r.ownership === "OWNED" ? workspaceName : (r.creator?.name ?? "Sans créateur"),
      ownership: r.ownership,
      accounts: 0,
      followers: 0,
      followersGained: 0,
      viewsInPeriod: 0,
      likesInPeriod: 0,
      postsInPeriod: 0,
      totalViews: 0,
      platforms: [],
    };
    g.accounts += 1;
    g.followers += r.followers;
    g.followersGained += r.followersGained ?? 0;
    g.viewsInPeriod += r.viewsInPeriod;
    g.likesInPeriod += r.likesInPeriod;
    g.postsInPeriod += r.postsInPeriod;
    g.totalViews += r.totalViews;
    if (!g.platforms.includes(r.platform)) g.platforms.push(r.platform);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.viewsInPeriod - a.viewsInPeriod);
}

// ---------------------------------------------------------------------------
// Divers
// ---------------------------------------------------------------------------

/**
 * Détail d'un compte. Reprend les filtres de la page (période, sélection de jour) restreints
 * à ce compte. Sans sélection : posts du plus récent au plus ancien ; avec une sélection :
 * posts classés par vues gagnées sur les jours choisis.
 */
export async function getAccountDetail(filters: Filters, accountId: string) {
  const account = await prisma.account.findFirst({ where: { id: accountId, workspaceId: filters.workspaceId }, include: { creator: true } });
  if (!account) return null;
  const f: Filters = { ...filters, accountId, platform: undefined, ownership: undefined, creatorId: undefined };
  const sort: PostSort = f.from ? "views" : "recent";
  const [overview, posts] = await Promise.all([getOverview(f), getTopPosts(f, { limit: 60, sort })]);
  return { account, overview, posts, sort };
}

/** `null` si le workspace n'existe plus (session obsolète, base réinitialisée…). */
export async function getWorkspace(workspaceId: string) {
  return prisma.workspace.findUnique({ where: { id: workspaceId } });
}

export async function getCreators(workspaceId: string) {
  return prisma.creator.findMany({ where: { workspaceId }, orderBy: { name: "asc" }, include: { _count: { select: { accounts: true } } } });
}

export async function getLastSyncRun(workspaceId: string) {
  return prisma.syncRun.findFirst({ where: { workspaceId }, orderBy: { startedAt: "desc" } });
}

/** Dernier rafraîchissement effectif (ajout de compte compris) + comptes en erreur + crédits. */
export async function getSyncStatus(workspaceId: string) {
  const [latest, running, failed, accounts, workspace] = await Promise.all([
    prisma.account.findFirst({ where: { workspaceId, lastSyncedAt: { not: null } }, orderBy: { lastSyncedAt: "desc" }, select: { lastSyncedAt: true } }),
    prisma.account.count({ where: { workspaceId, syncStatus: "RUNNING" } }),
    prisma.account.count({ where: { workspaceId, syncStatus: "ERROR" } }),
    prisma.account.count({ where: { workspaceId, isActive: true } }),
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { providerCredits: true, providerCreditsAt: true } }),
  ]);
  return { at: latest?.lastSyncedAt ?? null, running, failed, accounts, credits: workspace?.providerCredits ?? null };
}
