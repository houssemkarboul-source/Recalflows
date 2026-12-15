import { Session } from "next-auth";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { db } from "@/lib/db";
import { Role } from "@prisma/client";

export async function requireTenantAccess(
  session: Session | null, 
  requiredClinicId: string, 
  requiredRoles: Role[]
) {
  if (!session?.user) {
    throw new UnauthorizedError("Session expirée ou absente.");
  }
  
  // Utilisation de activeOrganizationId supposé injecté par le middleware Auth
  const organizationId = (session.user as any).activeOrganizationId;

  const membership = await db.membership.findFirst({
    where: {
      userId: session.user.id,
      organizationId: organizationId,
      OR: [
        { clinicId: requiredClinicId },
        { clinicId: null } // Accès global à l'organisation
      ]
    }
  });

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
