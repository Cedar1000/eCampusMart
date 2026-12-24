import { Controller, Get, Param, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { HELP_TOPICS } from './entities/help-article.entity';
import type { HelpTopic } from './entities/help-article.entity';
import { HelpService } from './help.service';

export class ListHelpArticlesDto {
  @IsOptional()
  @IsIn(HELP_TOPICS)
  topic?: HelpTopic;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

// GET /help/articles and GET /help/articles/:slug (admin issue #26)
@Controller('help')
export class HelpController {
  constructor(private readonly help: HelpService) {}

  @Get('articles')
  list(@Query() { topic, search }: ListHelpArticlesDto) {
    return this.help.list(topic, search);
  }

  @Get('articles/:slug')
  open(@Param('slug') slug: string, @CurrentUser() user?: User) {
    return this.help.open(slug, user?.id);
  }
}
