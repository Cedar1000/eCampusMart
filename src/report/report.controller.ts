import { Body, Controller, HttpStatus, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { CreateReportDto } from './dto/create-report.dto';
import { ReportService } from './report.service';

@Controller('reports')
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  // POST /reports { targetType, targetId, listingKind?, category, details? }
  // 201 for a new report; 200 with the earlier one when the user's report on
  // it is still open. The app shows the same confirmation either way
  @Post()
  async create(
    @Body() dto: CreateReportDto,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, data } = await this.reportService.create(dto, user.id);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return {
      status: 'success',
      message: "Thanks for telling us. We'll take a look.",
      data,
    };
  }
}
