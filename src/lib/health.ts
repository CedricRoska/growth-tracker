import { prisma } from "@/lib/prisma";

/** Au-delà de ce délai sans rafraîchissement réussi, on considère les données périmées (cron quotidien + marge). */
export const STALE_AFTER_MS = 30 * 3_600_000;

export type SyncHealth = {
  lastSuccessAt: Date | null;
  hoursSinceSuccess: number | null;
  stale: boolean;
  lastRun: { startedAt: Date; status: string; trigger: string; error: string | null; accountsFailed: number } | null;
  /** Dernier run terminé en erreur (ou interrompu). */
  lastRunFailed: boolean;
  accountsInError: number;
};

/** État de santé du rafraîchissement d'un workspace : sert au bandeau de l'app et aux alertes. */
export async function getSyncHealth(workspaceId: string): Promise<SyncHealth> {
  const [lastOk, lastRun, accountsInError] = await Promise.all([
    prisma.syncRun.findFirst({ where: { workspaceId, status: "OK" }, orderBy: { startedAt: "desc" }, select: { finishedAt: true, startedAt: true } }),
    prisma.syncRun.findFirst({
      where: { workspaceId, status: { not: "RUNNING" } },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, status: true, trigger: true, error: true, accountsFailed: true },
    }),
    prisma.account.count({ where: { workspaceId, isActive: true, syncStatus: "ERROR" } }),
  ]);
  const lastSuccessAt = lastOk?.finishedAt ?? lastOk?.startedAt ?? null;
  const hoursSinceSuccess = lastSuccessAt ? (Date.now() - lastSuccessAt.getTime()) / 3_600_000 : null;
  return {
    lastSuccessAt,
    hoursSinceSuccess,
    stale: lastSuccessAt == null || Date.now() - lastSuccessAt.getTime() > STALE_AFTER_MS,
    lastRun,
    lastRunFailed: lastRun?.status === "ERROR",
    accountsInError,
  };
}
