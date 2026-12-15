# RecallFlow — Spécification Technique Détaillée v1.0
**Stack target:** Next.js (App Router) + TypeScript Strict + PostgreSQL + Prisma + Redis / BullMQ + Auth.js (NextAuth v5) + Stripe Billing
**Conformité & Juridiction:** Canada / Québec (Loi 25), SANS aucune donnée clinique en v1.

---

## 1. Vue d'ensemble & Principes Structurants

### 1.1 Objectif Produit
RecallFlow est un SaaS B2B vertical pour cliniques dentaires du Québec et du Canada. Son rôle principal est la **récupération des rendez-vous perdus** (annulations de dernière minute, patients inactifs, traitements présentés non réalisés) **sans remplacer le PMS** (Practice Management System) existant.

### 1.2 Principes non négociables (v1)
1. **Zéro Donnée Clinique en v1 :** Seules les coordonnées minimales de contact, les métadonnées de rendez-vous (date/heure, type générique, praticien ID, statut) et les consentements sont conservés. Aucun historique médical, diagnostic ou plan de traitement détaillé n'est stocké dans RecallFlow (réduction drastique de l'empreinte Loi 25 / PHIPA).
2. **Tenancy Stricte par Construction :** Chaque requête en base est scopée dynamiquement par `organizationId` (et `clinicId` le cas échéant). Un utilisateur d'une organisation A ne peut en aucun cas accéder aux données d'une organisation B.
3. **Audit Immuable (Append-Only) :** Toutes les actions sensibles (consultation patient, export CSV, envoi SMS, modification de rôle, synchronisation PMS) émettent un événement d'audit inaltérable.
4. **Idempotence des Écritures PMS & Messagerie :** Toute opération modifiant le PMS ou expédiant un SMS/email est munie d'une clé d'idempotence basée sur `(clinicId, pmsId)` ou un UUID unique d'opération.

---

## 2. Architecture Modulaire & Infrastructure

### 2.1 Topologie des composants
RecallFlow est conçu comme un **monolithe modulaire** déployable en un seul artefact web (Next.js App Router sur Vercel/Node.js) adossé à un **worker de tâche asynchrone** (BullMQ sur Node.js).

```
                      +---------------------------------------+
                      |       Client Web / PWA (React)        |
                      +------------------+--------------------+
                                         | HTTPS / REST
                                         v
                      +---------------------------------------+
                      |         Next.js (App Router)          |
                      |  - Middleware Tenant & RBAC Auth      |
                      |  - Route Handlers /api/v1/*           |
                      |  - Server Actions UI                  |
                      +---+-------------------------------+---+
                          |                               |
        +-----------------+---------------+               |
        | Modules Métier (src/modules/*)  |               |
        +---------------------------------+               |
        | - identity/     - waitlist/     |               |
        | - patients/     - filling/      |               |
        | - scheduling/   - messaging/    |               |
        | - reactivation/ - analytics/    |               |
        | - integrations/ - billing/      |               |
        +---------------+-----------------+               |
                        |                                 |
                        v                                 v
        +-------------------------------+   +-------------------------------+
        |    PostgreSQL (Prisma ORM)    |   |     Redis (BullMQ Queue)      |
        | - Managed DB (Canada / CA-Central)| | - Jobs Async & Webhook Processing
        +-------------------------------+   +---------------+---------------+
                                                            |
                                                            v
                                            +-------------------------------+
                                            |   Worker Service (BullMQ)     |
                                            | - Sync Open Dental API        |
                                            | - Dispatcher SMS/Email        |
                                            | - Relances & Expirations      |
                                            +-------------------------------+
```

### 2.2 Structure du Code (`src/modules/*`)
```
src/
  app/
    (auth)/               # Routes de connexion, invitation, MFA
    (dashboard)/          # Application principale (multi-clinique)
    api/v1/               # Handlers API REST publics/internes
  modules/
    identity/             # Authentification, RBAC, Organisations, Audit
    patients/             # Contact minimal, consentements Loi 25, Opt-out
    scheduling/           # Miroir agendas, synchronisation PMS
    reactivation/         # Segmentation, campagnes de relance, attribution ROI
    waitlist/             # Inscriptions liste d'attente, scoring explicable
    filling/              # Moteur d'urgence annulations (< 5 min)
    messaging/            # Providers SMS/Email, templates bilingues, boîte d'entrée
    analytics/            # Rapports revenus récupérés, métriques d'efficacité
    integrations/         # Connecteur Open Dental REST, import CSV
    billing/              # Abonnements Stripe Billing, quotas
  lib/
    db/                   # Prisme client & Middleware tenant-guard
    audit/                # Logger d'événements d'audit immuables
    crypto/               # Chiffrement AES-256-GCM des coordonnées/clés PMS
    jobs/                 # BullMQ queues & definitions
    providers/            # Interfaces SMS (Twilio/Vonage) et Email (Resend)
```

---

## 3. Modèle de Données (Prisma Schema Reference)

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

enum Role {
  OWNER
  ADMIN
  MANAGER
  RECEPTION
  COORDINATOR
  READONLY
}

enum ConsentStatus {
  GRANTED
  REVOKED
  PENDING
}

enum ConsentChannel {
  SMS
  EMAIL
}

enum AppointmentStatus {
  SCHEDULED
  CONFIRMED
  CANCELLED
  NO_SHOW
  COMPLETED
}

enum OfferStatus {
  PENDING
  ACCEPTED
  EXPIRED
  CANCELLED
}

enum MessageDirection {
  OUTBOUND
  INBOUND
}

enum MessageStatus {
  QUEUED
  SENT
  DELIVERED
  FAILED
  RECEIVED
}

enum CampaignStatus {
  DRAFT
  SCHEDULED
  RUNNING
  PAUSED
  COMPLETED
  CANCELLED
}

enum SyncStatus {
  SUCCESS
  FAILED
  IN_PROGRESS
}

model Organization {
  id        String   @id @default(uuid())
  name      String
  slug      String   @unique
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  clinics       Clinic[]
  memberships   Membership[]
  subscriptions Subscription[]

  @@map("organizations")
}

model Clinic {
  id             String   @id @default(uuid())
  organizationId String
  name           String
  pmsType        String   // "OPEN_DENTAL", "CSV_IMPORT", etc.
  timeZone       String   @default("America/Toronto")
  locale         String   @default("fr-CA")
  phone          String?
  email          String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  organization   Organization    @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  memberships    Membership[]
  patients       Patient[]
  appointments   Appointment[]
  waitlistEntries WaitlistEntry[]
  campaigns      Campaign[]
  integrations   Integration[]
  auditEvents    AuditEvent[]

  @@index([organizationId])
  @@map("clinics")
}

model User {
  id             String    @id @default(uuid())
  email          String    @unique
  name           String?
  passwordHash   String?
  mfaEnabled     Boolean   @default(false)
  mfaSecret      String?
  mfaBackupCodes String[]  @default([])
  lastLoginAt    DateTime?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  memberships Membership[]
  auditEvents AuditEvent[]

  @@map("users")
}

model Membership {
  id             String   @id @default(uuid())
  userId         String
  organizationId String
  clinicId       String?  // null si accès global organisation
  role           Role     @default(RECEPTION)
  createdAt      DateTime @default(now())

  user         User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  clinic       Clinic?      @relation(fields: [clinicId], references: [id], onDelete: Cascade)

  @@unique([userId, organizationId, clinicId])
  @@index([organizationId, clinicId])
  @@map("memberships")
}

model Patient {
  id             String   @id @default(uuid())
  clinicId       String
  pmsId          String   // ID natif dans le PMS (ex: Open Dental PatNum)
  firstNameEnc   String   // Chiffré AES-256
  lastNameEnc    String   // Chiffré AES-256
  emailEnc       String?  // Chiffré AES-256
  phoneEnc       String?  // Chiffré AES-256 E.164
  preferredLang  String   @default("fr") // "fr" ou "en"
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  clinic          Clinic          @relation(fields: [clinicId], references: [id], onDelete: Cascade)
  consents        Consent[]
  appointments    Appointment[]
  waitlistEntries WaitlistEntry[]
  offers          Offer[]
  messages        Message[]

  @@unique([clinicId, pmsId])
  @@index([clinicId])
  @@map("patients")
}

model Consent {
  id         String         @id @default(uuid())
  patientId  String
  channel    ConsentChannel
  status     ConsentStatus  @default(PENDING)
  source     String         // "OPT_IN_FORM", "SMS_KEYWORD", "IMPORT"
  proof      String?        // Preuve textuelle / IP / Horodatage
  grantedAt  DateTime?
  revokedAt  DateTime?
  createdAt  DateTime       @default(now())

  patient Patient @relation(fields: [patientId], references: [id], onDelete: Cascade)

  @@index([patientId, channel])
  @@map("consents")
}

model Appointment {
  id             String            @id @default(uuid())
  clinicId       String
  patientId      String
  pmsId          String            // ID natif AptNum
  providerId     String?           // Code/Id du dentiste/hygiéniste
  startTime      DateTime
  endTime        DateTime
  serviceType    String            // "HYGIENE", "RESTO", "EMERGENCY"
  status         AppointmentStatus @default(SCHEDULED)
  estimatedValue Decimal           @db.Decimal(10, 2)
  createdAt      DateTime          @default(now())
  updatedAt      DateTime          @updatedAt

  clinic  Clinic  @relation(fields: [clinicId], references: [id], onDelete: Cascade)
  patient Patient @relation(fields: [patientId], references: [id], onDelete: Cascade)
  offers  Offer[]

  @@unique([clinicId, pmsId])
  @@index([clinicId, startTime, status])
  @@map("appointments")
}

model WaitlistEntry {
  id           String   @id @default(uuid())
  clinicId     String
  patientId    String
  preferences  Json     // { preferredDays: [], preferredTimeSlots: [], preferredProviderId: null }
  priorityScore Int     @default(0)
  scoreFactors Json     // { valueWeight: 40, urgencyWeight: 30, responsiveness: 20, waitTime: 10 }
  status       String   @default("ACTIVE") // "ACTIVE", "FILLED", "EXPIRED", "CANCELLED"
  expiresAt    DateTime?
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  clinic  Clinic  @relation(fields: [clinicId], references: [id], onDelete: Cascade)
  patient Patient @relation(fields: [patientId], references: [id], onDelete: Cascade)

  @@index([clinicId, status, priorityScore])
  @@map("waitlist_entries")
}

model Offer {
  id            String      @id @default(uuid())
  appointmentId String
  patientId     String
  token         String      @unique // Jeton cryptographique HMAC à usage unique
  status        OfferStatus @default(PENDING)
  expiresAt     DateTime
  respondedAt   DateTime?
  createdAt     DateTime    @default(now())

  appointment Appointment @relation(fields: [appointmentId], references: [id], onDelete: Cascade)
  patient     Patient     @relation(fields: [patientId], references: [id], onDelete: Cascade)

  @@index([token])
  @@index([appointmentId, status])
  @@map("offers")
}

model Campaign {
  id             String         @id @default(uuid())
  clinicId       String
  name           String
  segmentType    String         // "INACTIVE_6M", "OVERDUE_RECALL", "UNFILLED_TREATMENT"
  status         CampaignStatus @default(DRAFT)
  templateFr     String
  templateEn     String
  scheduledAt    DateTime?
  completedAt    DateTime?
  totalTargeted  Int            @default(0)
  totalConverted Int            @default(0)
  revenueEarned  Decimal        @default(0.00) @db.Decimal(10, 2)
  createdAt      DateTime       @default(now())

  clinic     Clinic              @relation(fields: [clinicId], references: [id], onDelete: Cascade)
  recipients CampaignRecipient[]
  messages   Message[]

  @@index([clinicId, status])
  @@map("campaigns")
}

model CampaignRecipient {
  id          String   @id @default(uuid())
  campaignId  String
  patientId   String
  status      String   @default("PENDING") // "SENT", "RESPONDED", "CONVERTED", "FAILED"
  convertedAt DateTime?

  campaign Campaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)

  @@unique([campaignId, patientId])
  @@map("campaign_recipients")
}

model Message {
  id               String           @id @default(uuid())
  patientId        String
  campaignId       String?
  direction        MessageDirection
  channel          ConsentChannel
  body             String
  status           MessageStatus    @default(QUEUED)
  providerMessageId String?
  classifiedIntent String?          // "CONFIRM", "CANCEL", "RESCHEDULE", "STOP", "UNKNOWN"
  cost             Decimal          @default(0.000) @db.Decimal(6, 4)
  sentAt           DateTime?
  createdAt        DateTime         @default(now())

  patient  Patient   @relation(fields: [patientId], references: [id], onDelete: Cascade)
  campaign Campaign? @relation(fields: [campaignId], references: [id], onDelete: SetNull)

  @@index([patientId, createdAt])
  @@map("messages")
}

model Integration {
  id           String     @id @default(uuid())
  clinicId     String
  provider     String     // "OPEN_DENTAL"
  configEnc    String     // Secret API chiffré (ApiKey, BaseUrl, DeveloperKey)
  syncStatus   SyncStatus @default(SUCCESS)
  lastSyncAt   DateTime?
  lastError    String?
  createdAt    DateTime   @default(now())
  updatedAt    DateTime   @updatedAt

  clinic Clinic @relation(fields: [clinicId], references: [id], onDelete: Cascade)

  @@unique([clinicId, provider])
  @@map("integrations")
}

model AuditEvent {
  id             String   @id @default(uuid())
  organizationId String
  clinicId       String?
  userId         String?
  action         String   // "PATIENT_VIEW", "EXPORT_CSV", "CAMPAIGN_LAUNCH", "ROLE_CHANGE"
  entityType     String
  entityId       String
  changes        Json?    // { before: {}, after: {} }
  ipAddress      String?
  userAgent      String?
  createdAt      DateTime @default(now())

  clinic Clinic? @relation(fields: [clinicId], references: [id], onDelete: SetNull)
  user   User?   @relation(fields: [userId], references: [id], onDelete: SetNull)

  @@index([organizationId, createdAt])
  @@map("audit_events")
}

model Subscription {
  id                   String   @id @default(uuid())
  organizationId       String
  stripeCustomerId     String   @unique
  stripeSubscriptionId String?  @unique
  planTier             String   // "STARTER", "GROWTH", "ENTERPRISE"
  status               String   // "TRIALING", "ACTIVE", "PAST_DUE", "CANCELED"
  trialEndsAt          DateTime?
  currentPeriodEndsAt  DateTime?
  createdAt            DateTime @default(now())
  updatedAt            DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@map("subscriptions")
}
```

---

## 4. Matrice RBAC & Isolation Multi-tenant

### 4.1 Rôles et Autorisations Côté Serveur

| Action / Feature | OWNER | ADMIN | MANAGER | RECEPTION | COORDINATOR | READONLY |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Gérer Organisation & Facturation | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Inviter / Gérer Utilisateurs & Rôles | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Configurer Connecteur PMS & Integration | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Lancer Campagne de Réactivation | ✅ | ✅ | ✅ | ❌ | ✅ | ❌ |
| Inscrire / Gérer Liste d'Attente | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Déclencher Remplissage Urgence (Offre) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Consulter Boîte de Réponses SMS | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Consulter Rapports & Métriques ROI | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Exporter Rapport CSV (Audit obligatoire)| ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |

### 4.2 Helper Tenant-Guard (`src/lib/tenant-guard.ts`)
Tout accès aux données passe obligatoirement par le guard serveur qui injecte automatiquement les filtres tenant sur Prisma :

```typescript
import { Session } from "next-auth";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { db } from "@/lib/db";

export async function requireTenantAccess(session: Session | null, requiredClinicId: string, requiredRoles: string[]) {
  if (!session?.user) throw new UnauthorizedError("Session expirée ou absente.");
  
  const membership = await db.membership.findFirst({
    where: {
      userId: session.user.id,
      OR: [
        { clinicId: requiredClinicId },
        { clinicId: null, organizationId: session.user.activeOrganizationId }
      ]
    }
  });

  if (!membership || !requiredRoles.includes(membership.role)) {
    throw new ForbiddenError("Accès refusé pour cette clinique ou ce rôle.");
  }

  return { userId: session.user.id, organizationId: membership.organizationId, clinicId: requiredClinicId, role: membership.role };
}
```

---

## 5. Contrats API REST (`/api/v1/*`)

Tous les endpoints retournent du JSON au format standard :
- Succès : `{ "success": true, "data": { ... } }`
- Erreur : `{ "success": false, "error": { "code": "INVALID_INPUT", "message": "..." } }`

### 5.1 Endpoints Core

#### `POST /api/v1/clinics/:clinicId/patients/import-csv`
- **Rôle minimum :** `ADMIN`
- **Payload:** `multipart/form-data` (fichier `csv`, mapping colonnes)
- **Headers:** `Idempotency-Key: <UUID>`
- **Réponse (200 OK):**
```json
{
  "success": true,
  "data": {
    "batchId": "imp_98723498234",
    "totalRows": 450,
    "importedCount": 442,
    "rejectedCount": 8,
    "errors": [
      { "row": 12, "reason": "Format téléphone E.164 invalide (+1514...)" }
    ]
  }
}
```

#### `POST /api/v1/clinics/:clinicId/waitlist`
- **Rôle minimum :** `RECEPTION`
- **Payload:**
```json
{
  "patientId": "pat_12345",
  "preferences": {
    "preferredDays": ["MONDAY", "WEDNESDAY"],
    "preferredTimeSlots": ["MORNING"],
    "preferredProviderId": "prov_789"
  }
}
```
- **Réponse (201 Created):**
```json
{
  "success": true,
  "data": {
    "waitlistEntryId": "wl_550e8400",
    "priorityScore": 75,
    "scoreFactors": { "valueWeight": 30, "urgencyWeight": 25, "responsiveness": 20 }
  }
}
```

#### `POST /api/v1/clinics/:clinicId/filling/trigger`
- **Déclencheur :** Détection d'annulation ou action manuelle
- **Payload:**
```json
{
  "appointmentId": "apt_998811",
  "strategy": "CONTROLLED_BATCH",
  "batchSize": 3
}
```
- **Réponse (200 OK):**
```json
{
  "success": true,
  "data": {
    "fillingJobId": "job_fill_00192",
    "candidatesEvaluated": 14,
    "offersSent": 3,
    "expiresAt": "2026-12-12T15:30:00Z"
  }
}
```

#### `GET /api/v1/offers/claim?token=:token` (Public Patient Page)
- **Rôle :** Public (Jeton signé HMAC)
- **Réponse (200 OK):**
```json
{
  "success": true,
  "data": {
    "clinicName": "Clinique Dentaire Mont-Royal",
    "appointmentTime": "2026-12-14T09:00:00Z",
    "serviceType": "Nettoyage & Examen",
    "status": "PENDING",
    "expiresAt": "2026-12-12T15:30:00Z"
  }
}
```

#### `POST /api/v1/offers/confirm` (Public Patient Action)
- **Payload:** `{ "token": "HMAC_TOKEN_STRING" }`
- **Réponse (200 OK):**
```json
{
  "success": true,
  "data": {
    "status": "ACCEPTED",
    "confirmationMessage": "Votre rendez-vous du 14 décembre à 09h00 est confirmé !"
  }
}
```

---

## 6. Spécification Connecteur Open Dental REST API

### 6.1 Authentification & Endpoints Open Dental
- **Auth:** Header `Authorization: ODTouch DeveloperKey/ApiKey`
- **Endpoints Interroges :**
  - `GET /appointments?AptDateTime=...` (Agenda miroir)
  - `GET /patients?PatNum=...` (Validation fiche)
  - `PUT /appointments/:AptNum` (Mise à jour statut `AptStatus=1` -> Confirme)

### 6.2 Résolution des Conflits & Fiabilité
1. **Source de vérité unique :** Le PMS Open Dental prévaut TOUJOURS. Si un créneau offert par RecallFlow est réservé en parallèle directement dans le PMS par la réceptionniste, l'offre RecallFlow est immédiatement révoquée avec statut `CANCELLED_PMS_CONFLICT`.
2. **Mécanisme Anti-Désynchronisation :** Un job de réconciliation s'exécute chaque 15 minutes. Si une désynchronisation > 30 minutes est détectée, une alerte visuelle et par courriel est émise au manager de la clinique.

---

## 7. Moteur de Messagerie Bilingue & Opt-out Loi 25

### 7.1 Implémentation des Templates & Opt-Out
- Tout message SMS non-transactionnel contient obligatoirement : `Répondre STOP pour se désabonner.` (ou `Reply STOP to opt out.`).
- Dès réception de l'inbound `STOP`, `ARRET`, `QUIT` ou `UNSUBSCRIBE` :
  1. Le statut du `Consent` passe immédiatement à `REVOKED`.
  2. Aucun message non-transactionnel ne peut plus être émis vers ce numéro (bloqué au niveau applicatif avant même l'appel Twilio).

### 7.2 Classification Automatique des Réponses SMS
Les réponses Inbound des patients sont analysées via un classifieur d'intention léger (regex + modèle de mots clés français/anglais) :
- `CONFIRM` ("Oui", "Je confirme", "Yes") -> Valide l'offre / confirme le RDV.
- `CANCEL` ("Non", "Annuler", "No") -> Libère l'offre pour le candidat suivant.
- `QUESTION` ("Quel est l'adresse?", "Combien ça coûte?") -> Transféré vers la Boîte de Réponses Partagée pour la réception.
- `STOP` ("STOP", "ARRET") -> Traité automatiquement par l'opt-out.

---

## 8. Algorithme de Score Liste d'Attente & Offres Signées

### 8.1 Formule de Scoring Explicable ($S$)
Chaque candidat $i$ sur la liste d'attente reçoit un score $S_i \in [0, 100]$ réévalué dynamiquement :

$$S_i = (w_v \cdot V_i) + (w_u \cdot U_i) + (w_r \cdot R_i) + (w_w \cdot W_i)$$

Où :
- $V_i$ (Poids Valeur) : Valeur estimée du soin (ex: 40%).
- $U_i$ (Poids Urgence) : Ancienneté de la dernière visite (> 12 mois = score élevé).
- $R_i$ (Poids Réactivité) : Taux de réponse historique du patient aux SMS (< 15 min = bonus).
- $W_i$ (Poids Attente) : Nombre de jours écoulés depuis l'inscription sur la liste.

Chaque score est accompagné de sa justification lisible par la réception (ex: *"Score 85 : Forte valeur de soin + Réponse habituelle < 5 min"*).

### 8.2 Sécurité des Offres Signées (HMAC-SHA256)
L'URL d'offre envoyée par SMS au patient ne nécessite pas de mot de passe mais est protégée par un jeton temporaire signé :
`token = HMAC-SHA256(appointmentId + patientId + expiresAt, SECRET_KEY)`
- Expiration stricte (ex: 15 minutes).
- Usage unique : Une fois l'offre acceptée ou expirée, le jeton devient caduc.

---

## 9. Architecture des Jobs Asynchrones (BullMQ / Redis)

| Nom de la File | Déclencheur | Fréquence / SLA | Action |
|---|---|---|---|
| `pms-sync-queue` | Schedule / Webhook | 5 à 15 min | Synchronise l'agenda miroir et la liste des annulations. |
| `cancel-filling-queue` | Annulation détectée | SLA < 5 min | Calcule les scores, sélectionne les candidats et expédie la 1re vague d'offres SMS. |
| `offer-expiration-queue` | Émission d'offre | 15 min (Delay) | Vérifie si l'offre a été confirmée ; si non, la marque `EXPIRED` et déclenche le candidat suivant. |
| `campaign-dispatch-queue` | Lancement de campagne | Planifié | Envoie les messages de relance en respectant la limite de débit Twilio (1 SMS/s). |
| `audit-cleanup-queue` | Schedule Quotidien | 24h | Purge/Archive les événements d'audit de plus de 24 mois selon la politique de rétention. |

---

## 10. Sécurité, Loi 25 & Observabilité

### 10.1 Mesures de Sécurité & Privacy by Design
- **Chiffrement au Repos :** Champs `firstName`, `lastName`, `email`, `phone` chiffrés en base via AES-256-GCM.
- **Masquage dans les Logs :** Pino logger configuré avec redressement automatique des PII (`phone`, `email`, `name`, `token`).
- **Registre des Incidents (Loi 25) :** Registre interne de sécurité prêt pour la Commission d'accès à l'information du Québec (CAI).

### 10.2 Observabilité & Alerting
- Sentry configuré pour la capture des exceptions d'intégration PMS et échecs Twilio.
- Alertes Slack/Email auto déclenchées si :
  - Taux d'échec SMS > 5% sur 1 heure.
  - Interruption de sync Open Dental > 30 min.

---

## 11. Modèle de Facturation Stripe Billing

### 11.1 Grille tarifaire (CAD)
- **Plan Starter :** 299 $ CAD / mois / clinique (jusqu'à 500 SMS/mois inclus).
- **Plan Growth :** 599 $ CAD / mois / clinique (jusqu'à 2 000 SMS/mois inclus + Remplissage urgence < 5 min).
- **Plan Multi-sites :** Sur devis (Gestion multi-cliniques centralisée, volume SMS sur mesure).

### 11.2 Essai Gratuit & Gestion des Suspendus
- Essai gratuit de 30 jours sans carte obligatoire à l'inscription.
- À l'expiration de l'essai : Bannière de blocage. Passage en mode `READ_ONLY` pendant 7 jours avant suspension complète des écritures.

---

## 12. Découpage en 8 Sprints & Definition of Done

```
+-------------------------------------------------------------------------------+
| S1 : Socle, Auth & Multi-Tenant (M1)                                          |
| S2 : Gestion Patients & Consentements Loi 25 (M2)                             |
| S3 : Intégration PMS Open Dental & Agenda Miroir (M3/M9)                      |
| S4 : Moteur de Messagerie SMS/Email & 1re Campagne Réactivation (M4/M7)       |
| S5 : Liste d'Attente & Offres Signées (M5)                                    |
| S6 : Moteur de Remplissage Automatique des Annulations < 5 min (M6)           |
| S7 : Tableau de Bord Analytique & Calcul du ROI Récupéré (M8)                 |
| S8 : Facturation Stripe Billing, Santé Plateforme & Recette Pilote (M10)      |
+-------------------------------------------------------------------------------+
```

### Definition of Done (DoD) exigée par Sprint :
1. Code TypeScript validé en mode strict sans aucun `any`.
2. Tests unitaires et d'intégration validés via Vitest.
3. Tests d'isolation Multi-tenant passés avec succès.
4. Événements d'audit émis pour toute écriture/lecture sensible.
5. Zéro donnée PII ou secret présent dans les logs ou le code fonte.

---

## 13. Registre de Risques & Décisions Ouvertes

| Risque Identifié | Impact | Atténuation Technique |
|---|---|---|
| Latence ou coupure de l'API REST Open Dental de la clinique | Élevé | Retries exponentiels sur BullMQ + mode dégradé avec Import CSV de secours. |
| Blocage / Filtrage des numéros SMS par les opérateurs canadiens | Moyen | Enregistrement préalable A2P 10DLC / Numéros courts vérifiés Canada auprès de Twilio. |
| Refus de confirmation patient car délai d'expiration trop court | Moyen | Délai configurable par la clinique (15 min à 60 min). |

---
*Fin de la Spécification Technique Détaillée RecallFlow v1.0*
