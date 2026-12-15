import { Session } from "next-auth";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { db } from "@/lib/db";
import { Role } from "@prisma/client";

// Fonction principale pour valider l'accès multi-tenant
// Objectif : Vérifier que l'utilisateur authentifié a accès à l'organisation et clinique spécifiées avec les rôles requis
// Étape 1 : Valider la présence d'une session utilisateur valide
// Étape 2 : Récupérer l'ID de l'organisation active depuis la session (injecté par le middleware Auth)
// Étape 3 : Rechercher l'appartenance (Membership) de l'utilisateur pour l'organisation et clinique cible
// Étape 4 : Vérifier que l'appartenance existe et que le rôle de l'utilisateur est dans la liste autorisée
// Étape 5 : Retourner le contexte tenant (userId, organizationId, clinicId, rôle) si valide
//
// IMPORTANT : Cette fonction doit être appelée côté serveur avant toute opération sensible (lecture/écriture DB, accès API, etc.)
// Elle garantit l'isolation multi-tenant : un utilisateur ne peut accéder qu'aux données de son organisation/clinique
//
export async function requireTenantAccess(
  session: Session | null, 
  requiredClinicId: string, 
  requiredRoles: Role[]
) {
  // Étape 1 : Vérifier la présence d'une session utilisateur valide
  if (!session?.user) {
    throw new UnauthorizedError("Session expirée ou absente.");
  }
  
  // Utilisation de activeOrganizationId supposé injecté par le middleware Auth
  // Étape 2 : Récupérer l'ID de l'organisation active depuis la session utilisateur
  // La propriété activeOrganizationId est injectée par le middleware d'authentification (Auth.js)
  const organizationId = (session.user as any).activeOrganizationId;

  // Étape 3 : Rechercher l'appartenance (Membership) de l'utilisateur pour l'organisation et clinique spécifiées
  // On vérifie que l'utilisateur appartient à l'organisation et a accès à la clinique (ou accès global si clinicId est null)
  const membership = await db.membership.findFirst({
    // Filtre pour s'assurer que l'appartenance correspond à l'utilisateur, l'organisation et la clinique (ou accès global)
    where: {
      // Vérification : l'utilisateur appartient à l'organisation et a un rôle autorisé
      userId: session.user.id,
      organizationId: organizationId,
      OR: [
        { clinicId: requiredClinicId },
        { clinicId: null } // Accès global à l'organisation
      ]
    }
  });

  // Étape 4 : Vérifier que l'appartenance existe et que le rôle de l'utilisateur est autorisé
  // Si l'appartenance est manquante ou si le rôle n'est pas dans la liste autorisée, refuser l'accès
  if (!membership || !requiredRoles.includes(membership.role)) {
    throw new ForbiddenError("Accès refusé pour cette clinique ou ce rôle.");
  }

  return { 
    userId: session.user.id, 
    organizationId, 
    clinicId: requiredClinicId, 
    role: membership.role 
  };
}
