import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from 'src/auth/entities/user.entity';

// .invalid is reserved (RFC 2606): no mail can reach it, so nobody can get a
// sign-in code or password reset for the account
export const SUPPORT_EMAIL = 'support@ecampusmart.invalid';
export const SUPPORT_FIRST_NAME = 'eCampusMart';
export const SUPPORT_LAST_NAME = 'Support';

// The official Support account: a user row, so the existing chat works with
// it unchanged. It can never be signed into:
// - no password, and an address that can't receive codes
// - isActive false, which login, Clerk sign-in, token refresh, the API
//   middleware and the chat socket all refuse
// Staff reply as it from /admin/support. It's created when the server starts
@Injectable()
export class SupportAccountService implements OnApplicationBootstrap {
  private readonly logger = new Logger('SupportAccount');
  private cachedId: Promise<string> | null = null;

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
  ) {}

  async onApplicationBootstrap() {
    try {
      this.logger.log(`Support account: ${await this.id()}`);
    } catch (error) {
      this.logger.error('Could not set up the Support account', error);
    }
  }

  // The account's user id, created on first use
  id(): Promise<string> {
    this.cachedId ??= this.findOrCreate().catch((error: unknown) => {
      this.cachedId = null;
      throw error;
    });
    return this.cachedId;
  }

  async isSupport(participantId: string | null | undefined) {
    return !!participantId && participantId === (await this.id());
  }

  private async find() {
    return this.userRepo.findOne({
      where: { role: UserRole.SUPPORT, email: SUPPORT_EMAIL },
      select: ['id'],
    });
  }

  private async findOrCreate() {
    const existing = await this.find();
    if (existing) return existing.id;

    try {
      const created = await this.userRepo.save(
        this.userRepo.create({
          firstName: SUPPORT_FIRST_NAME,
          lastName: SUPPORT_LAST_NAME,
          email: SUPPORT_EMAIL,
          role: UserRole.SUPPORT,
          password: null,
          isActive: false,
          emailVerified: true,
          isVerified: true,
        }),
      );
      return created.id;
    } catch (error) {
      // Another server instance created it at the same time (unique email)
      const raced = await this.find();
      if (raced) return raced.id;
      throw error;
    }
  }
}
