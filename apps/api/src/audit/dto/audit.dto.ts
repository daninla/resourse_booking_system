import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export const AUDIT_ENTITIES = ['resource', 'booking', 'user'] as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];

export class ListAuditQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({ description: '`nextCursor` from the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({ enum: AUDIT_ENTITIES })
  @IsOptional()
  @IsIn(AUDIT_ENTITIES)
  entity?: AuditEntity;

  @ApiPropertyOptional({ format: 'uuid', description: 'History of one entity (with `entity`)' })
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({ example: 'booking.cancelled', description: 'Exact action name' })
  @IsOptional()
  @Matches(/^[a-z]+\.[a-z_]+$/)
  action?: string;
}

export class AuditActorDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;
}

export class AuditLogDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'booking.cancelled' })
  action: string;

  @ApiProperty({ enum: AUDIT_ENTITIES })
  entity: string;

  @ApiProperty({ format: 'uuid' })
  entityId: string;

  @ApiProperty({ type: AuditActorDto, nullable: true, description: 'Null for system actions' })
  actor: AuditActorDto | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  payload: Record<string, unknown>;

  @ApiProperty()
  createdAt: Date;
}

export class AuditPageDto {
  @ApiProperty({ type: [AuditLogDto] })
  items: AuditLogDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;
}
