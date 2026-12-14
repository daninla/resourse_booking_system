import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { decodeCursor, toPage } from '../common/pagination/cursor';
import type { Prisma, User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UserDto, type UserPageDto } from './dto/user.dto';
import type { ListUsersQuery } from './dto/list-users.query';

const userCursor = z.object({ email: z.string().min(1), id: z.uuid() });

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  timezone?: string;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Case-insensitive thanks to the citext column. */
  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async getById(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found', HttpStatus.NOT_FOUND);
    return user;
  }

  /**
   * No "does the e-mail exist?" pre-check: two concurrent registrations would both pass it.
   * The unique index decides, and dbErrorMapper turns its violation into 409 EMAIL_TAKEN.
   */
  create(input: CreateUserInput): Promise<User> {
    return this.prisma.user.create({ data: input });
  }

  /** Admin: keyset on (email, id); `q` is a case-insensitive substring of the e-mail. */
  async list(query: ListUsersQuery): Promise<UserPageDto> {
    const where: Prisma.UserWhereInput[] = [];
    if (query.q) where.push({ email: { contains: query.q, mode: 'insensitive' } });
    if (query.cursor) {
      const after = decodeCursor(query.cursor, userCursor);
      where.push({ OR: [{ email: { gt: after.email } }, { email: after.email, id: { gt: after.id } }] });
    }
    const rows = await this.prisma.user.findMany({
      where: { AND: where },
      orderBy: [{ email: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, (u) => ({ email: u.email, id: u.id }), UserDto.from);
  }
}
