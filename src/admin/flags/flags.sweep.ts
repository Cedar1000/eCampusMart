import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AdminFlagsService } from './admin-flags.service';

// Looks for new automatic flags every 15 minutes (admin issue #23). Nothing in
// listing, report or order code calls it, so a slow or failed scan never
// affects them
@Injectable()
export class FlagsSweep {
  constructor(private readonly flags: AdminFlagsService) {}

  @Cron('*/15 * * * *')
  sweep() {
    return this.flags.sweep();
  }
}
