import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export const HELP_TOPICS = [
  'wallet-withdrawals',
  'listing-fees',
  'orders-handover',
  'identity-nin',
  'stores-plans',
  'account',
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];
export type HelpArticleStatus = 'draft' | 'published';

// A Help Centre article (admin issue #26). Support staff write them in the
// admin back office; the app reads the published ones (GET /help/articles)
@Entity('help_article')
export class HelpArticle extends BaseEntity {
  // The address the app opens it by, e.g. withdrawal-pending
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 120 })
  slug: string;

  // Addresses it had while published, so old links still open it
  @Column({ type: 'varchar', array: true, default: () => "'{}'" })
  previousSlugs: string[];

  @Index()
  @Column({ type: 'varchar' })
  topic: HelpTopic;

  @Column({ type: 'varchar', length: 120 })
  title: string;

  // Markdown
  @Column({ type: 'text' })
  body: string;

  @Index()
  @Column({ type: 'varchar', default: 'draft' })
  status: HelpArticleStatus;

  // Order within its topic, smallest first
  @Column({ type: 'int', default: 0 })
  position: number;

  // The last time it was published; kept when it goes back to draft
  @Column({ type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ type: 'uuid' })
  updatedById: string;

  @Column({ type: 'varchar' })
  updatedByName: string;
}
