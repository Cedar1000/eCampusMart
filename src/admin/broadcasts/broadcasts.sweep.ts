import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AdminBroadcastsService } from './admin-broadcasts.service';

// Sends scheduled push broadcasts when they're due (admin issue #25)
@Injectable()
export class BroadcastsSweep {
  private readonly logger = new Logger('BroadcastsSweep');

  constructor(private readonly broadcasts: AdminBroadcastsService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep() {
    try {
      await this.broadcasts.sweep();
    } catch (error) {
      this.logger.error('Broadcast sweep failed', error as Error);
    }
  }
}
