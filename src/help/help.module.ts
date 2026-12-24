import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HelpArticleView } from './entities/help-article-view.entity';
import { HelpArticle } from './entities/help-article.entity';
import { HelpController } from './help.controller';
import { HelpService } from './help.service';

// The app's Help Centre; articles are written in the admin back office
@Module({
  imports: [TypeOrmModule.forFeature([HelpArticle, HelpArticleView])],
  controllers: [HelpController],
  providers: [HelpService],
})
export class HelpModule {}
