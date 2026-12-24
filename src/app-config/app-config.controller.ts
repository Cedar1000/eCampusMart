import { Controller, Get } from '@nestjs/common';
import { AppConfigService, appConfigView } from './app-config.service';

// GET /app-config, with no sign-in: the app reads it at launch, before
// anything else, to know whether to ask for an update or show maintenance
// (admin issue #27)
@Controller('app-config')
export class AppConfigController {
  constructor(private readonly config: AppConfigService) {}

  @Get()
  async get() {
    return {
      status: 'success',
      data: appConfigView(await this.config.current()),
    };
  }
}
