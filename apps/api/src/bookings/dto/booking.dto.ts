import { ApiProperty } from '@nestjs/swagger';
import type { Booking } from '../../generated/prisma/client';
import { BookingStatus } from '../../generated/prisma/enums';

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

  static from(b: Booking): BookingDto {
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
    };
  }
}
