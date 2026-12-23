import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, IsNull, Repository } from 'typeorm';
import { Staff } from '../entities/staff.entity';
import { adminJwtSecretProblem } from './staff-tokens';
import { decryptTotpSecret, TotpKeyError, totpKeyProblem } from './totp';

// Checks the admin sign-in keys when the server starts, so a missing or
// changed key shows up in the log straight away, not as a 500 at someone's
// sign-in. It only logs: the rest of the app keeps running either way
@Injectable()
export class AdminKeysCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('AdminKeys');

  constructor(
    @InjectRepository(Staff) private readonly staffRepo: Repository<Staff>,
  ) {}

  async onApplicationBootstrap() {
    try {
      await this.check();
    } catch (error) {
      this.logger.error('Could not check the admin sign-in keys', error);
    }
  }

  async check() {
    const problems = [adminJwtSecretProblem(), totpKeyProblem()].filter(
      (problem): problem is string => problem !== null,
    );
    for (const problem of problems) {
      this.logger.error(`${problem}. Staff can't sign in until it's fixed`);
    }
    if (totpKeyProblem()) return;

    // Every enrolled secret must decrypt with the current key. One that
    // doesn't means the key changed since that staff member enrolled
    const enrolled = await this.staffRepo
      .createQueryBuilder('staff')
      .select(['staff.id'])
      .addSelect('staff.totpSecret')
      .where({ totpSecret: Not(IsNull()) })
      .getMany();

    const unreadable = enrolled.filter((staff) => {
      try {
        decryptTotpSecret(staff.totpSecret as string);
        return false;
      } catch (error) {
        if (error instanceof TotpKeyError) return true;
        throw error;
      }
    });

    if (unreadable.length) {
      this.logger.error(
        `ADMIN_TOTP_KEY can't decrypt the two-factor secret of ${unreadable.length} of ${enrolled.length} enrolled staff ` +
          `(staff ids: ${unreadable.map((staff) => staff.id).join(', ')}). ` +
          'The key changed since they enrolled, so their sign-in fails. Put the old key back, ' +
          'or reset their two-factor so they enrol again with the current key',
      );
    }
  }
}
