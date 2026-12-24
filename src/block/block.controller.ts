import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type IQuery from 'interfaces/query.Interface';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { BlockService } from './block.service';
import { BlockUserDto } from './dto/block-user.dto';

// POST /blocks, DELETE /blocks/:targetId and GET /blocks (admin issue #19)
@Controller('blocks')
export class BlockController {
  constructor(private readonly blockService: BlockService) {}

  // 201 for a new block; 200 with the existing one when already blocked
  @Post()
  async block(
    @Body() { targetId }: BlockUserDto,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, data } = await this.blockService.block(user.id, targetId);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { status: 'success', message: 'Blocked', data };
  }

  @Delete(':targetId')
  async unblock(
    @Param('targetId', ParseUUIDPipe) targetId: string,
    @CurrentUser() user: User,
  ) {
    await this.blockService.unblock(user.id, targetId);
    return { status: 'success', message: 'Unblocked', data: null };
  }

  @Get()
  list(@Query() query: Partial<IQuery>, @CurrentUser() user: User) {
    return this.blockService.list(user.id, query);
  }
}
