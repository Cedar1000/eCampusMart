import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SuspensionService } from './suspension.service';

// Ends suspensions whose time is up, so their listings show again even if the
// user doesn't sign in
@Injectable()
export class SuspensionSweep {
  private readonly logger = new Logger('SuspensionSweep');

  constructor(private readonly suspensionService: SuspensionService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    try {
      await this.suspensionService.endExpired();
    } catch (error) {
      this.logger.error('Suspension sweep failed', error as Error);
    }
  }
}
