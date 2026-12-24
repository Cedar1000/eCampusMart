import { Controller, Get, Param, Query, ParseUUIDPipe } from '@nestjs/common';
import type IQuery from 'interfaces/query.Interface';
import { CampusLocationService } from './campus-location.service';

// Read only: categories and handover locations are changed by super-admins
// in the admin back office (admin issue #24)
@Controller('campus-locations')
export class CampusLocationController {
  constructor(private readonly campusLocationService: CampusLocationService) {}

  @Get()
  findAll(@Query() query: Partial<IQuery>) {
    if (query.search) query.search = `name,${query.search}`;

    return this.campusLocationService.findAll(query);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Partial<IQuery>,
  ) {
    return this.campusLocationService.findOne(id, query);
  }
}
