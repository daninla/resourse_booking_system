import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Booking } from '../../generated/prisma/client';
import { BookingStatus, ResourceType } from '../../generated/prisma/enums';

export class BookingResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ResourceType, enumName: 'ResourceType' })
  type: ResourceType;

  @ApiProperty({ example: 'Europe/Kyiv' })
  timezone: string;
}

export class BookingUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;
}

export class BookingDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  resourceId: string;

  @ApiProperty({ format: 'uuid', description: 'Author' })
  userId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ description: 'UTC instant' })
  startAt: Date;

  @ApiProperty({ description: 'UTC instant, exclusive' })
  endAt: Date;

  @ApiProperty({ enum: BookingStatus, enumName: 'BookingStatus' })
  status: BookingStatus;

  @ApiProperty({ type: Date, nullable: true })
  cancelledAt: Date | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  cancelledBy: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ type: BookingResourceDto, description: 'In lists and GET /bookings/:id' })
  resource?: BookingResourceDto;

  @ApiPropertyOptional({ type: BookingUserDto, description: 'Admin list only' })
  user?: BookingUserDto;

  static from(
    b: Booking & {
      resource?: { id: string; name: string; type: ResourceType; timezone: string };
      user?: { id: string; email: string };
    },
  ): BookingDto {
    return {
      id: b.id,
      resourceId: b.resourceId,
      userId: b.userId,
      title: b.title,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      cancelledAt: b.cancelledAt,
      cancelledBy: b.cancelledBy,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      ...(b.resource && {
        resource: { id: b.resource.id, name: b.resource.name, type: b.resource.type, timezone: b.resource.timezone },
      }),
      ...(b.user && { user: { id: b.user.id, email: b.user.email } }),
    };
  }
}

export class BookingPageDto {
  @ApiProperty({ type: [BookingDto] })
  items: BookingDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;
}
