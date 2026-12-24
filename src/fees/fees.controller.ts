import { Controller, Get } from '@nestjs/common';

import { FeesService } from './fees.service';

@Controller('fees')
export class FeesController {
  constructor(private readonly fees: FeesService) {}

  // In naira, like the rest of the app's amounts
  @Get()
  async findAll() {
    const fees = await this.fees.current();
    return {
      status: 'success',
      data: {
        currency: 'NGN',
        product: { perUnit: fees.productPerUnit / 100 },
        housing: { perListing: fees.housingPerListing / 100 },
        service: { perListing: fees.servicePerListing / 100 },
      },
    };
  }
}
