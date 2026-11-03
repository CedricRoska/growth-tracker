/**
 * Alerte par email via l'API Resend (https://resend.com), sans dépendance.
 * Désactivé tant que RESEND_API_KEY et ALERT_EMAIL ne sont pas renseignés.
 * ALERT_EMAIL accepte plusieurs adresses séparées par des virgules.
 */
export async function sendAlertEmail(subject: string, text: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = (process.env.ALERT_EMAIL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!apiKey || to.length === 0) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.ALERT_FROM ?? "Growth Tracker <onboarding@resend.dev>",
        to,
        subject: `[Growth Tracker] ${subject}`,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("Resend", res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (e) {
    console.error("Resend", e);
    return false;
  }
}
