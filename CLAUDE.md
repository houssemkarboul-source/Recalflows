# RecallFlow — Guide de Développement & Rules

## System Overview
RecallFlow est un SaaS B2B vertical pour cliniques dentaires du Québec/Canada (Next.js + TypeScript + PostgreSQL).
Document de référence : `docs/SPEC_TECHNIQUE.md`.

## Core Technical Rules (Non-Négociables)
1. **TypeScript Strict :** Pas de `any`, typage explicite partout.
2. **Multi-Tenant Isolation :** Tout appel DB ou route API DOIT vérifier le scope `organizationId` (et `clinicId`) via `requireTenantAccess` (`src/lib/tenant-guard.ts`).
3. **Audit Log System :** Toute action sensible (accès patient, modification de rôle, campagne, export, écriture PMS) DOIT émettre un `AuditEvent`.
4. **Zéro Donnée Clinique :** Seules les coordonnées de contact, métadonnées de RDV et consentements sont autorisés. Aucune donnée médicale.
5. **Chiffrement au Repos :** Les PII (`firstName`, `lastName`, `phone`, `email`) sont chiffrés en base (AES-256-GCM). Aucun PII dans les logs (`pino`).
6. **Loi 25 / Opt-out Instantané :** Respect immédiat des demandes de désabonnement (`STOP`/`ARRET`).

## Key Project Commands
- `pnpm dev` — Lancer le serveur Next.js en développement
- `pnpm build` — Build de production
- `pnpm test` — Lancer les tests Vitest
- `pnpm test:e2e` — Lancer les tests Playwright
- `pnpm db:migrate` — Appliquer les migrations Prisma
- `pnpm db:seed` — Seeder la base avec des données fictives réalistes (AUCUNE donnée réelle)
