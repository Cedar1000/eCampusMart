import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

// One user opening one article on one day (Lagos time), counted once
// (admin issue #26). The admin back office shows views in the last 30 days
@Entity('help_article_view')
@Index(['articleId', 'userId', 'day'], { unique: true })
export class HelpArticleView {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  articleId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'date' })
  day: string;
}
