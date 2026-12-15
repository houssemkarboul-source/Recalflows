// Classe d'erreur pour accès non authentifié (401)
// Utilisation : Quand aucune session utilisateur n'est trouvée
export class UnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

// Classe d'erreur pour accès non autorisé (403)
// Utilisation : Quand l'utilisateur n'a pas les rôles requis pour l'action
export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}
