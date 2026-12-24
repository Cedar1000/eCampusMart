import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ArrayContains, Brackets, Repository } from 'typeorm';
import { HelpArticle } from './entities/help-article.entity';
import type { HelpTopic } from './entities/help-article.entity';
import { HelpArticleView } from './entities/help-article-view.entity';

// Lagos is UTC+1 all year
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
export const lagosDay = (now = new Date()) =>
  new Date(now.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

// What the app gets: never who edited it
const view = (article: HelpArticle) => ({
  id: article.id,
  slug: article.slug,
  topic: article.topic,
  title: article.title,
  body: article.body,
  position: article.position,
  updatedAt: article.updatedAt,
});

// The app's Help Centre (admin issue #26): published articles only
@Injectable()
export class HelpService {
  constructor(
    @InjectRepository(HelpArticle)
    private readonly articleRepo: Repository<HelpArticle>,
    @InjectRepository(HelpArticleView)
    private readonly viewRepo: Repository<HelpArticleView>,
  ) {}

  // By topic, then position. There are few, so not paged
  async list(topic?: HelpTopic, search?: string) {
    const query = this.articleRepo
      .createQueryBuilder('article')
      .where("article.status = 'published'");
    if (topic) query.andWhere('article.topic = :topic', { topic });
    const term = search?.trim();
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      query.andWhere(
        new Brackets((q) =>
          q
            .where('article.title ILIKE :like', { like })
            .orWhere('article.body ILIKE :like', { like }),
        ),
      );
    }
    const rows = await query
      .orderBy('article.topic', 'ASC')
      .addOrderBy('article.position', 'ASC')
      .addOrderBy('article.title', 'ASC')
      .getMany();
    return { status: 'success', count: rows.length, data: rows.map(view) };
  }

  // By its address, or an address it had before. Counts one view per user
  // per day
  async open(slug: string, userId?: string) {
    const article =
      (await this.articleRepo.findOneBy({ slug, status: 'published' })) ??
      (await this.articleRepo.findOneBy({
        previousSlugs: ArrayContains([slug]),
        status: 'published',
      }));
    if (!article) throw new NotFoundException('No article with that address');

    if (userId) {
      await this.viewRepo
        .createQueryBuilder()
        .insert()
        .values({ articleId: article.id, userId, day: lagosDay() })
        .orIgnore()
        .execute();
    }
    return { status: 'success', data: view(article) };
  }
}
