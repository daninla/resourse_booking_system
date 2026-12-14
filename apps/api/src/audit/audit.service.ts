import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

export interface AuditEntry {
  /** Null for system actions. */
  actorId: string | null;
  /** Dotted verb, e.g. `resource.deactivated`, `booking.cancelled`. */
  action: string;
  entity: 'resource' | 'booking' | 'user';
  entityId: string;
  payload?: Prisma.InputJsonObject;
}

/**
 * Append-only audit trail. Always written with the caller's transaction client, so an audit row
 * exists if and only if the change it describes was committed.
 */
@Injectable()
export class AuditService {
  async record(tx: Prisma.TransactionClient, ...entries: AuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await tx.auditLog.createMany({
      data: entries.map((e) => ({ ...e, payload: e.payload ?? {} })),
    });
  }
}
