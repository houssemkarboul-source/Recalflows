## 9. Sécurité, confidentialité et non-fonctionnel (transverse)

- **Loi 25 / privacy by design** : collecte minimale, registre d'incidents, contrats sous-traitants, minimisation/masquage dans les logs, portabilité et destruction en fin de contrat — à faire valider par un conseiller juridique avant commercialisation (spec §7.2).
- `CLAUDE.md` du repo reprendra les règles de la spec §13.1 (TypeScript strict, filtre tenant obligatoire, aucune donnée patient réelle dans code/tests/captures, audit sur toute action sensible, aucun secret en code/log, aucune fonctionnalité clinique).
- **Logger d'audit** : `src/lib/audit.ts` pour journaliser les actions sensibles de manière immuable (ex: accès patient, modification de rôle, campagne, export, écriture PMS).

## 10. Livrable de cette phase : `docs/SPEC_TECHNIQUE.md`

Structure proposée (un seul document, en français) :
1. Vue d'ensemble + décisions structurantes (reprendre spec §1, §3, §8.1).
2. Architecture cible + diagramme modules/flux (annulation→offre→PMS ; campagne→réponse→RDV).
3. Modèle de données complet (schéma Prisma annoté, rétention, index, contraintes d'unicité).
4. Matrice RBAC M1 + modèle de menace multi-tenant (isolation applicative, tests attendus).
5. Contrats API `/v1/*` (patients, appointments, waitlist, offers, campaigns, webhooks/pms, analytics, integrations — tableau §8.2 de la spec, étendu avec payloads/réponses/erreurs/idempotence).
6. Spécification du connecteur Open Dental + import CSV (auth, sync, conflits, alertes).
7. Spécification messagerie (provider abstraction, templates FR/EN, opt-out, retry/backoff, classification des réponses).
8. Algorithme de score liste d'attente + stratégies d'offre/expiration (explicabilité).
9. Jobs BullMQ (noms, déclencheurs, SLA < 5 min annulation, < 30 min remplissage).
10. Sécurité/Loi 25, observabilité, sauvegardes, NFR chiffrées.
11. Plan de facturation Stripe (plans, limites de messages, essai).
12. Découpage en 8 sprints (mapping M1→S1 … M9/M10→S8) avec livrable démontrable par sprint, définition de « terminé », risques et signaux d'alerte (reprise spec annexe p.9–10).
13. Décisions ouvertes à valider (fournisseur SMS canadien, prix exacts, accès API PMS québécois, interprétation Loi 25, méthode de calcul du revenu attribué).