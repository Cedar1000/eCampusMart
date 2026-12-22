import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { OpenSupportDto, SupportService } from './support.service';

// Contact support, for the mobile app. See docs/CHAT.md, "Contact support"
@Controller('support')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Post('conversation')
  @HttpCode(HttpStatus.OK)
  open(@Body() dto: OpenSupportDto, @CurrentUser() user: User) {
    return this.supportService.open(user.id, dto);
  }
}
