import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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
}
