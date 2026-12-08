import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { CoordinatorAgent } from '../agents/coordinatorAgent';
import { OperatorRole } from '../shared/types';
import { HybridStateRepository } from './repository';
import { ValidOperatorRoleSchema } from './schemas';

export type WriteRoleGuard = (
  req: Request,
  res: Response,
  entityId: string
) => Promise<{ role: OperatorRole; name: string } | null>;

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Resolves the active RBAC operator from request headers, enforcing constant-time
 * `OPERATOR_API_TOKEN` verification when configured in production.
 */
export function extractOperator(req: Request): { role: OperatorRole; name: string } {
  const rawRole = String(req.header('x-operator-role') ?? 'EMERGENCY_COORDINATOR').trim().toUpperCase();
  const parsedRole = ValidOperatorRoleSchema.safeParse(rawRole);
  let role: OperatorRole = parsedRole.success ? parsedRole.data : 'VIEWER';

  const requiredToken = process.env.OPERATOR_API_TOKEN?.trim();
  if (requiredToken && role !== 'VIEWER') {
    const authHeader = String(req.header('authorization') ?? '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const tokenHeader = String(req.header('x-operator-token') ?? '').trim();
    const supplied = bearer || tokenHeader;
    if (!supplied || !safeTokenEquals(supplied, requiredToken)) {
      role = 'VIEWER';
    }
  }

  const nameHeader = String(req.header('x-operator-name') ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 60);
  const name = nameHeader || (role === 'VIEWER' ? 'Read-Only Observer' : 'Duty Coordinator');
  return { role, name };
}

export function isWriteAuthorized(role: OperatorRole): boolean {
  return role !== 'VIEWER';
}

export function createWriteRoleGuard(
  coordinator: CoordinatorAgent,
  repo: HybridStateRepository
): WriteRoleGuard {
  return async (req, res, entityId) => {
    const actor = extractOperator(req);
    if (!isWriteAuthorized(actor.role)) {
      coordinator.recordAudit({
        actorRole: actor.role,
        actorName: actor.name,
        action: 'RBAC_DENIED',
        entityType: 'RBAC',
        entityId,
        summary: `Blocked ${req.method} ${req.path} for role ${actor.role}`,
      });
      await repo.saveSnapshot(coordinator.getSnapshot());
      res.status(403).json({
        error: `Role ${actor.role} is read-only and cannot modify live relief dispatch state.`,
      });
      return null;
    }
    return actor;
  };
}
