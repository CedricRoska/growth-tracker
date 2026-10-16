/** Types, constantes et calculs de périodes partagés client / serveur (aucune dépendance Node ici). */
export type Period = 7 | 30 | 90;
export const PERIODS: Period[] = [7, 30, 90];

export type SeriesPoint = { date: string; views: number; likes: number; followers: number; selected?: boolean };

/** Les journées sont calées sur minuit heure de Paris : « 7 oct. » = la journée du 7 pour l'utilisateur. */
export const TZ = "Europe/Paris";
const DAY = 86_400_000;

function tzOffsetMs(date: Date, tz = TZ): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Minuit (heure de Paris) du jour contenant `date`. */
export function dayStart(date: Date, tz = TZ): Date {
  const off = tzOffsetMs(date, tz);
  const local = new Date(date.getTime() + off);
  const utcMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  // L'offset peut changer entre `date` et minuit (changement d'heure) : on le recalcule à minuit.
  return new Date(utcMidnight - tzOffsetMs(new Date(utcMidnight - off), tz));
}

/** Clé YYYY-MM-DD du jour (heure de Paris). */
export function dayKey(date: Date, tz = TZ): string {
  const local = new Date(date.getTime() + tzOffsetMs(date, tz));
  return local.toISOString().slice(0, 10);
}

/** Minuit (heure de Paris) correspondant à une clé YYYY-MM-DD ; null si invalide. */
export function parseDayKey(key: string | undefined | null, tz = TZ): Date | null {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [y, m, d] = key.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 12)); // midi UTC : toujours le bon jour local en Europe
  const start = dayStart(guess, tz);
  return Number.isNaN(start.getTime()) ? null : start;
}

export function addDays(date: Date, n: number, tz = TZ): Date {
  return dayStart(new Date(date.getTime() + n * DAY + 12 * 3_600_000), tz);
}

export type Selection = { from: string; to: string };

export type Bounds = {
  /** Plage sur laquelle KPI, classements et top posts sont calculés. */
  start: Date;
  end: Date;
  /** Plage précédente, de même longueur, pour la comparaison. */
  prevStart: Date;
  lengthDays: number;
  /** Fenêtre du graphique : `days` jours calendaires jusqu'à aujourd'hui, début de chaque jour. */
  dayStarts: number[];
  windowStart: Date;
  selection: Selection | null;
  /** « sur 7 j », « le 7 oct. », « du 5 au 7 oct. » */
  label: string;
};

const fmtDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: TZ });

export function formatSelection(sel: Selection | null, days: number): string {
  if (!sel) return `sur ${days} j`;
  const from = parseDayKey(sel.from);
  const to = parseDayKey(sel.to);
  if (!from || !to) return `sur ${days} j`;
  if (sel.from === sel.to) return `le ${fmtDay.format(from)}`;
  return `du ${fmtDay.format(from)} au ${fmtDay.format(to)}`;
}

/**
 * Calcule les bornes à partir des filtres. Sans sélection : les `days` derniers jours calendaires
 * (aujourd'hui inclus). Avec sélection (`from` / `to` en YYYY-MM-DD, bornée à la fenêtre) :
 * les journées choisies, du premier minuit au dernier minuit + 1 jour (ou maintenant).
 */
export function computeBounds(days: Period, from?: string, to?: string, now: Date = new Date()): Bounds {
  const today = dayStart(now);
  const windowStart = addDays(today, -(days - 1));
  const dayStarts: number[] = [];
  for (let d = windowStart; d.getTime() <= today.getTime(); d = addDays(d, 1)) dayStarts.push(d.getTime());

  let selection: Selection | null = null;
  let start = windowStart;
  let end = now;
  const f = parseDayKey(from);
  const t = parseDayKey(to ?? from);
  if (f && t) {
    const a = f.getTime() <= t.getTime() ? f : t;
    const b = f.getTime() <= t.getTime() ? t : f;
    const clampedA = a.getTime() < windowStart.getTime() ? windowStart : a;
    const clampedB = b.getTime() > today.getTime() ? today : b;
    if (clampedA.getTime() <= clampedB.getTime()) {
      selection = { from: dayKey(clampedA), to: dayKey(clampedB) };
      start = clampedA;
      end = new Date(Math.min(addDays(clampedB, 1).getTime(), now.getTime()));
    }
  }
  const lengthDays = selection ? Math.round((addDays(parseDayKey(selection.to)!, 1).getTime() - start.getTime()) / DAY) : days;
  const prevStart = addDays(start, -lengthDays);
  return { start, end, prevStart, lengthDays, dayStarts, windowStart, selection, label: formatSelection(selection, days) };
}
