import { AlertTriangle } from "lucide-react";
import { getSyncHealth } from "@/lib/health";
import { formatRelative } from "@/lib/format";
import { SyncButton } from "@/components/layout/sync-button";

/**
 * Bandeau d'alerte en haut de chaque page quand les données sont périmées (pas de
 * rafraîchissement réussi depuis plus de 30 h) ou que le dernier run a échoué.
 */
export async function StaleBanner({ workspaceId }: { workspaceId: string }) {
  const h = await getSyncHealth(workspaceId);
  if (!h.stale && !h.lastRunFailed) return null;

  const title = h.stale
    ? h.lastSuccessAt
      ? `Données non rafraîchies depuis ${formatRelative(h.lastSuccessAt).replace(/^il y a /, "")}`
      : "Aucun rafraîchissement réussi pour le moment"
    : "Le dernier rafraîchissement automatique a échoué";
  const detail = h.lastRun?.error ? h.lastRun.error.slice(0, 180) : h.lastRun ? `${h.lastRun.accountsFailed} compte(s) en erreur lors du dernier run` : null;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-amber-300/60 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100 md:px-6">
      <AlertTriangle className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <span className="font-medium">{title}.</span>{" "}
        <span className="text-amber-800/80 dark:text-amber-200/80">
          Le rafraîchissement automatique tourne chaque matin à 7 h ; relance-le à la main si besoin.
          {detail ? ` Détail : ${detail}` : ""}
        </span>
      </div>
      <SyncButton />
    </div>
  );
}
