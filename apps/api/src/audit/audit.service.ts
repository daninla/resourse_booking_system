import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { decodeCursor, toPage } from '../common/pagination/cursor';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuditLogDto, AuditPageDto, ListAuditQuery } from './dto/audit.dto';

export interface AuditEntry {
  /** Null for system actions. */
  actorId: string | null;
  /** Dotted verb, e.g. `resource.deactivated`, `booking.cancelled`. */
  action: string;
  entity: 'resource' | 'booking' | 'user';
  entityId: string;
  payload?: Prisma.InputJsonObject;
}

/** Keyset position in (createdAt DESC, id DESC) order. */
const auditCursor = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });

/**
 * Append-only audit trail. Always written with the caller's transaction client, so an audit row
 * exists if and only if the change it describes was committed.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(tx: Prisma.TransactionClient, ...entries: AuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await tx.auditLog.createMany({
      data: entries.map((e) => ({ ...e, payload: e.payload ?? {} })),
    });
  }

  /** Newest first; keyset on (created_at, id), served backwards by audit_logs_created_at_id_idx. */
  async list(query: ListAuditQuery): Promise<AuditPageDto> {
    const where: Prisma.AuditLogWhereInput[] = [];
    if (query.entity) where.push({ entity: query.entity });
    if (query.entityId) where.push({ entityId: query.entityId });
    if (query.actorId) where.push({ actorId: query.actorId });
    if (query.action) where.push({ action: query.action });
    if (query.cursor) {
      const after = decodeCursor(query.cursor, auditCursor);
      const at = new Date(after.createdAt);
      where.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after.id } }] });
    }

    const rows = await this.prisma.auditLog.findMany({
      where: { AND: where },
      include: { actor: { select: { id: true, email: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return toPage(
      rows,
      query.limit,
      (r) => ({ createdAt: r.createdAt.toISOString(), id: r.id }),
      (r): AuditLogDto => ({
        id: r.id,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        actor: r.actor,
        payload: r.payload as Record<string, unknown>,
        createdAt: r.createdAt,
      }),
    );
  }
}
