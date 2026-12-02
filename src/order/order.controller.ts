import {
  Get,
  Post,
  Body,
  Patch,
  Param,
  Query,
  Controller,
  Delete,
  HttpCode,
  ParseUUIDPipe,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

import type IQuery from 'interfaces/query.Interface';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';

import { User } from 'src/auth/entities/user.entity';
import { OrderService } from './order.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { CompleteOrderDto } from './dto/complete-order.dto';
import { RateOrderDto } from './dto/rate-order.dto';
import { OrderRatingService } from './order-rating.service';
import { IncludeOrderRatingsInterceptor } from './interceptors/include-order-ratings.interceptor';
import { ActiveProductGuard } from './guards/active-product.guard';
import { IncludePartiesInterceptor } from 'src/common/interceptors/include-parties.interceptor';
import { FormatOrderAmountInterceptor } from './interceptors/format-order-amount.interceptor';

@Controller('orders')
export class OrderController {
  constructor(
    private readonly orderService: OrderService,
    private readonly orderRatingService: OrderRatingService,
  ) {}

  @Post()
  @UseGuards(ActiveProductGuard)
  create(@Body() createOrderDto: CreateOrderDto, @CurrentUser() user: User) {
    return this.orderService.create(createOrderDto, user.id);
  }

  @Get('seller')
  @UseInterceptors(
    FormatOrderAmountInterceptor,
    IncludePartiesInterceptor,
    IncludeOrderRatingsInterceptor,
  )
  findAsSeller(@Query() query: IQuery, @CurrentUser() user: User) {
    return this.orderService.findAll(query, 'seller', user.id);
  }

  @Get('buyer')
  @UseInterceptors(
    FormatOrderAmountInterceptor,
    IncludePartiesInterceptor,
    IncludeOrderRatingsInterceptor,
  )
  findAsBuyer(@Query() query: IQuery, @CurrentUser() user: User) {
    return this.orderService.findAll(query, 'buyer', user.id);
  }

  // The seller only; starts the delivery time
  @Patch(':id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.orderService.accept(id, user.id);
  }

  // The seller only, instead of accepting
  @Patch(':id/decline')
  decline(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.orderService.decline(id, user.id);
  }

  @Patch(':id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.orderService.cancel(id, user.id);
  }

  // The buyer with the seller's QR, or the seller with the buyer's code
  @Patch(':id/complete')
  complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() payload: CompleteOrderDto,
    @CurrentUser() user: User,
  ) {
    return payload.token
      ? this.orderService.complete(id, user.id, payload.token)
      : this.orderService.completeWithCode(id, user.id, payload.code!);
  }

  // Only an expired order, and only from the caller's own list
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    await this.orderService.remove(id, user.id);
  }

  // The buyer or seller rates the other side, once, after completion
  @Post(':id/rating')
  rate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rateOrderDto: RateOrderDto,
    @CurrentUser() user: User,
  ) {
    return this.orderRatingService.rate(id, rateOrderDto, user.id);
  }
}
