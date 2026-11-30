# Growth Tracker

SaaS interne (clone de viral.app) : centralise les performances des comptes TikTok / Instagram
qui font la promotion de la marque (comptes possédés en propre + comptes de créateurs tiers).
Premier client : Loucio (le fondateur et son associé). Langue de l'UI : français.

## Stack
- Next.js 16 (App Router, `src/`), React 19, TypeScript, Tailwind v4, shadcn/ui (style base-nova, Base UI).
- Prisma 7 + Postgres via `@prisma/adapter-pg`. Client généré dans `src/generated/prisma` (ignoré par git) → `npx prisma generate` après clone. Pool pg volontairement petit (`DATABASE_POOL_MAX`, 3) : sur Vercel, `DATABASE_URL` = pooler Supabase en mode transaction (6543) et `DIRECT_URL` = mode session (5432) pour les migrations, car le mode session plafonne à 15 clients. **Tout script local qui touche la base doit importer `dotenv/config` en premier**, sinon `SOCIAL_PROVIDER` est vide et le provider mock écrit de fausses données en prod.
- Auth.js v5 (credentials email + mot de passe, JWT). `src/proxy.ts` protège toutes les routes sauf `/login`, `/api/auth`, `/api/cron`.
- Déploiement Vercel. Rafraîchissement automatique via Vercel Cron (`vercel.json`) : chaque matin en mode `quick` (7 j), le lundi en mode `deep` (30 j), endpoint `/api/cron/sync?mode=` protégé par `CRON_SECRET`. Le bouton « Rafraîchir » / menu « Rafraîchir complet » (`SyncButton` / `LastSync` sur chaque page) reste disponible à tout moment. `vercel-build` = `prisma migrate deploy && next build`. `syncWorkspace` traite les comptes 4 par 4, refuse de démarrer si un run est en cours (< 20 min) et clôt les runs fantômes ; `maxDuration` 800 s (cron et layout). Les comptes Instagram prennent 20 à 40 s chacun (pages + images) : en séquentiel, 13 comptes dépassaient les 300 s et les runs restaient RUNNING sans données (incident du 1er au 3 nov. 2026).

## Architecture
- `src/lib/providers/` : abstraction `SocialProvider` (`getProfile`, `getRecentPosts`). `mock` (défaut, données déterministes qui évoluent dans le temps) et `scrapecreators` (API de données publiques, mapping à valider). Choix via `SOCIAL_PROVIDER`. ScrapeCreators : 1 crédit par appel, posts paginés (10 TikTok / 12 Instagram par page). Deux modes (`SyncMode`) : `quick` remonte `SYNC_QUICK_DAYS` (7) jours, `deep` remonte `SYNC_DEEP_DAYS` (30) jours ; `SYNC_MAX_PAGES` (10) borne le coût. Ajout d un compte = deep. TikTok renvoie le profil avec les posts ; Instagram non (profil redemandé au plus 1x/24h). Les crédits restants sont stockés sur `Workspace.providerCredits` et affichés dans `LastSync`.
- `src/lib/images.ts` : les URL d images TikTok / Instagram sont signées et expirent (~24 h), TikTok sert du HEIC. À chaque synchro on télécharge avatars et vignettes, on les réduit en WebP (sharp) et on stocke une data URL en base (`avatarUrl` / `thumbnailUrl`, source sans signature dans `avatarSource` / `thumbnailSource` pour ne pas re-télécharger). HEIC non décodable → repli sur l endpoint profil (JPEG).
- `src/lib/sync.ts` : synchronise un compte → upsert des posts + `PostSnapshot` + `AccountSnapshot`. Les métriques « sur la période » = vues / likes **gagnés** pendant la période (méthode viral.app), calculés par `src/lib/accrual.ts` à partir des `PostSnapshot` : gain entre deux photos réparti linéairement ; un post importé après coup sert de base (0 gain) alors qu un post publié depuis le dernier rafraîchissement est crédité de ses premières vues. Les followers restent interpolés depuis `AccountSnapshot`.
- `src/lib/periods.ts` : constantes/types partagés client-serveur + calcul des périodes (`computeBounds`) : journées calées sur minuit Europe/Paris, fenêtre = `days` jours calendaires, sélection d un jour ou d une plage via searchParams `from` / `to` (clic sur le graphique `ViewsChart`, puce dans `Filters`) ; KPI / classements / top posts suivent la sélection, le graphique garde la fenêtre (ne jamais importer `queries.ts` ou `prisma.ts` depuis un composant client : ça embarque `pg` dans le bundle navigateur).
- `src/lib/queries.ts` : agrégations du dashboard (overview, séries journalières, leaderboards comptes / créateurs, top posts). Filtres via searchParams (`days`, `platform`, `ownership`, `creator`).
- `src/lib/health.ts` + `StaleBanner` (layout) : bandeau si aucun run réussi depuis 30 h ou dernier run en erreur. Le cron renvoie 500 en cas de problème (Vercel marque l exécution en échec) et `src/lib/notify.ts` envoie un email via Resend si `RESEND_API_KEY` / `ALERT_EMAIL` sont définis.
- `src/actions/` : server actions (comptes, créateurs, auth, sync).
- Pages dans `src/app/(app)/` : dashboard, accounts, accounts/[id], posts (tableau d analyse `PostsAnalysisTable` : tri par colonne via searchParams `sort` / `dir`, base `basis` = gagné sur la période ou cumul, ratios likes / commentaires / partages / enregistrements sur vues au-delà de `MIN_VIEWS_FOR_RATES`), creators.

## Commandes
- `npm run db:local` (Postgres embarqué, port 54329, données dans `.local/pg`) · `npm run dev` · `npm run build` · `npm run lint` · `npm run typecheck`
- `npm run provider:check [handle]` : teste le provider configuré sur un vrai compte (mapping validé sur ScrapeCreators le 2026-10-05 ; Instagram ne fournit ni partages ni saves).
- `npm run db:migrate` (local) · `npm run db:deploy` (prod) · `npm run db:seed` (démo : 8 comptes, 45 jours d'historique)

## Documents
- `docs/analyse-concurrence.md` : viral.app, Whop, ClipAffiliates / Vyro vs Growth Tracker, et ce qu il manque.
- `docs/valeur-produit.md` : réflexion produit (comprendre, décider, rémunérer, relier au business) et priorités.

## Conventions
- Tout accès données passe par `requireSession()` et filtre par `workspaceId` (multi-tenant dès le départ).
- Composants serveur par défaut ; `"use client"` seulement pour interactions (filtres, dialogs, charts).
- Pas de secrets dans le code : tout dans `.env` (voir `.env.example`).
