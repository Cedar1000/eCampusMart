/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/ban-ts-comment */
import {
  Injectable,
  NestMiddleware,
  UnauthorizedException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import { User } from 'src/auth/entities/user.entity';
import { Repository } from 'typeorm';

import { Request, Response, NextFunction } from 'express';
import { promisify } from 'util';
import * as jwt from 'jsonwebtoken';
import { tokenVersionOf } from 'utils/signToken';
import { SuspensionService } from 'src/suspension/suspension.service';

@Injectable()
export class ProtectMiddleware implements NestMiddleware {
  constructor(
    @InjectRepository(User) private userRepository: Repository<User>,
    private readonly suspensionService: SuspensionService,
  ) {}

  private getToken(req: Request) {
    const authHeader = req.headers.authorization;
    const authHeaderExists = !!authHeader;
    if (!authHeaderExists) return;

    const authHeaderStartsCorrectlyFormatted = authHeader.startsWith('Bearer');
    if (!authHeaderStartsCorrectlyFormatted) return;

    const token = authHeader.split(' ')[1];
    if (!token) return;

    return token;
  }

  async use(req: Request, res: Response, next: NextFunction) {
    const token = this.getToken(req);

    if (!token) {
      throw new UnauthorizedException('No token provided TEST DEPLOYMENT!!!');
    }

    let decoded: any;
    let currentUser: User | null;
    try {
      // 2) Verify token
      decoded = await promisify<string, string>(jwt.verify)(
        token,
        // @ts-expect-error
        process.env.JWT_SECRET,
      );

      currentUser = await this.userRepository
        .createQueryBuilder('user')
        .addSelect('user.tokenVersion')
        .where('user.id = :id', { id: decoded.id })
        .getOne();
    } catch (error) {
      // Handle JWT verification errors
      throw new UnauthorizedException(error.message || 'Invalid token');
    }

    const now = Math.floor(Date.now() / 1000); // current time in seconds
    if (!currentUser || now > decoded.exp) {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Deleted with DELETE /auth/me, or deactivated
    if (!currentUser.isActive) {
      throw new UnauthorizedException('This account has been deleted');
    }

    // Before the session check: suspending ends every session, and the app
    // should get 403 ACCOUNT_SUSPENDED or ACCOUNT_BANNED, with the message for
    // its "account suspended" screen, not a plain 401
    await this.suspensionService.assertCanUse(currentUser);

    // The user has logged out since this token was made
    if (
      tokenVersionOf(decoded as { v?: unknown }) !==
      (currentUser.tokenVersion ?? 0)
    ) {
      throw new UnauthorizedException(
        'Your session has ended, please log in again',
      );
    }
    delete currentUser.tokenVersion;

    // TODO: Check if user changed password after json web token was issued
    res.locals.user = currentUser;
    next();
  }
}
