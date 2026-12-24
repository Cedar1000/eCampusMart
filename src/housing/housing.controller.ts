import {
  BadRequestException,
  Get,
  Body,
  Post,
  Param,
  Patch,
  Query,
  Delete,
  UseGuards,
  UseInterceptors,
  UsePipes,
  Controller,
  ValidationPipe,
  ParseUUIDPipe,
} from '@nestjs/common';

import type IQuery from 'interfaces/query.Interface';
import { HousingService } from './housing.service';

import { CreateHousingDto } from './dto/create-housing.dto';
import { UpdateHousingDto } from './dto/update-housing.dto';
import { ValidCampusLocationGuard } from './guards/valid-campus-location.guard';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { HousingUserDetailsInterceptor } from './interceptors/housing-user-details.interceptor';
import { IncludeIsLikedInterceptor } from './interceptors/has-liked-housing.interceptor';
import { HasHousingUploadBalanceGuard } from './guards/has-housing-upload-balance.guard';

import { HousingStatus } from './enums/housing-status.enum';
import {
  assertListingVisible,
  visibleListingsFor,
} from 'src/suspension/listing-visibility';
import { BlockService } from 'src/block/block.service';
@Controller('housings')
export class HousingController {
  constructor(
    private readonly housingService: HousingService,
    private readonly blocks: BlockService,
  ) {}

  @Post()
  @UseGuards(HasHousingUploadBalanceGuard, ValidCampusLocationGuard)
  @UsePipes(ValidationPipe)
  create(
    @Body() createHousingDto: CreateHousingDto,
    @CurrentUser() user: User,
  ) {
    createHousingDto.userId = user.id;

    // Set from the area when one is given, otherwise the housing is on the user's campus
    createHousingDto.campusId ??= user.campusId;

    if (!createHousingDto.campusId) {
      throw new BadRequestException(
        'locationId or a campus on your profile is required',
      );
    }

    return this.housingService.create(createHousingDto);
  }

  @Get()
  @UseInterceptors(IncludeIsLikedInterceptor, HousingUserDetailsInterceptor)
  findAll(@Query() query: IQuery, @CurrentUser() user: User) {
    query.relations = 'images';
    query.status = HousingStatus.ACTIVE;

    if (query.search) query.search = `title,${query.search}`;

    // Others never see a suspended or banned owner's housing, nor that of
    // someone they've blocked or been blocked by
    return this.housingService.findAll(
      query,
      visibleListingsFor('housing', user?.id),
    );
  }

  @Get('my-listings')
  @UseInterceptors(HousingUserDetailsInterceptor)
  getMyListings(@Query() query: IQuery, @CurrentUser() user: User) {
    query.relations = 'images';
    query.userId = user.id;

    if (query.search) query.search = `title,${query.search}`;

    return this.housingService.findAll(query);
  }

  @Get(':id')
  @UseInterceptors(IncludeIsLikedInterceptor, HousingUserDetailsInterceptor)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: IQuery,
    @CurrentUser() user: User,
  ) {
    query.relations = 'images';

    return this.housingService
      .findOne(id, query)
      .then(assertListingVisible(user?.id))
      .then(this.blocks.hideFrom(user?.id));
  }

  @Patch(':id')
  @UsePipes(ValidationPipe)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateHousingDto: UpdateHousingDto,
    @CurrentUser() user: User,
  ) {
    return this.housingService.update(id, updateHousingDto, user.id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.housingService.remove(id, user.id);
  }
}
