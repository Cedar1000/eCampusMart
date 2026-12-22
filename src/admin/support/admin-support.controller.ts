import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  CurrentStaff,
  StaffAuthGuard,
  StaffRoles,
} from '../auth/staff-auth.guard';
import { Staff, StaffRole } from '../entities/staff.entity';
import {
  AdminCannedRepliesService,
  CannedReplyDto,
  ListCannedRepliesDto,
} from './admin-canned-replies.service';
import {
  AdminSupportService,
  ListSupportConversationsDto,
  ListSupportMessagesDto,
  ReplyDto,
  UpdateSupportConversationDto,
} from './admin-support.service';

// The support inbox (contract tag Support): support conversations, replies as
// the Support account, and canned replies. Support staff and super-admins
@Controller('admin/support')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT)
export class AdminSupportController {
  constructor(
    private readonly supportService: AdminSupportService,
    private readonly cannedRepliesService: AdminCannedRepliesService,
  ) {}

  @Get('conversations')
  list(
    @Query() query: ListSupportConversationsDto,
    @CurrentStaff() staff: Staff,
  ) {
    return this.supportService.list(query, staff.id);
  }

  @Get('conversations/:conversationId')
  get(@Param('conversationId', ParseUUIDPipe) id: string) {
    return this.supportService.get(id);
  }

  @Patch('conversations/:conversationId')
  update(
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupportConversationDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.supportService.update(id, dto, actor);
  }

  @Get('conversations/:conversationId/messages')
  messages(
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query() query: ListSupportMessagesDto,
  ) {
    return this.supportService.messages(id, query);
  }

  @Post('conversations/:conversationId/messages')
  @HttpCode(HttpStatus.CREATED)
  reply(
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body() dto: ReplyDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.supportService.reply(id, dto, actor);
  }

  @Get('canned-replies')
  listCannedReplies(@Query() query: ListCannedRepliesDto) {
    return this.cannedRepliesService.list(query);
  }

  @Post('canned-replies')
  @HttpCode(HttpStatus.CREATED)
  createCannedReply(
    @Body() dto: CannedReplyDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.cannedRepliesService.create(dto, actor);
  }

  @Patch('canned-replies/:cannedReplyId')
  updateCannedReply(
    @Param('cannedReplyId', ParseUUIDPipe) id: string,
    @Body() dto: CannedReplyDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.cannedRepliesService.update(id, dto, actor);
  }

  @Delete('canned-replies/:cannedReplyId')
  removeCannedReply(
    @Param('cannedReplyId', ParseUUIDPipe) id: string,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.cannedRepliesService.remove(id, actor);
  }
}
