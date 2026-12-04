/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
// src/auth/guards/duplicate-email.guard.ts
import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ConflictException,
} from '@nestjs/common';

import { normalizeEmail } from '../normalize-email';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { AuthService } from '../auth.service';

@Injectable()
export class DuplicateEmailGuard implements CanActivate {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,

    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const { phoneNumber, countryCode, ...body } = request.body as {
      email?: string;
      phoneNumber?: string;
      countryCode?: string;
    };

    // Guards run before the body is validated, so it isn't lowercased yet
    const email = normalizeEmail(body.email) as string | undefined;

    if (!email) return true;

    await this.authService.removeUnverifiedAccounts(
      email,
      phoneNumber,
      countryCode,
    );

    const existingUser = await this.userRepository.findOne({
      where: [{ email }, { phoneNumber, countryCode }],
      select: ['id', 'email', 'phoneNumber', 'countryCode'],
    });

    if (existingUser) {
      if (existingUser.email === email) {
        throw new ConflictException('Email is already exists!');
      }
      if (existingUser.phoneNumber === phoneNumber) {
        throw new ConflictException('Phone number is already exists!');
      }
    }

    return true;
  }
}
