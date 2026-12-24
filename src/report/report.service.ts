import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ArrayOverlap, MoreThan, QueryFailedError, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Conversation } from 'src/chat/entities/conversation.entity';
import { Message, MessageType } from 'src/chat/entities/message.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Review } from 'src/review/entities/review.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { isPubliclyVisible } from 'src/suspension/listing-visibility';
import { CreateReportDto } from './dto/create-report.dto';
import { Report } from './entities/report.entity';
import { CATEGORIES_FOR, DAILY_REPORT_LIMIT, dueAtFor } from './report-rules';
import type { ReportListingKind, ReportOwnerType } from './report-rules';

// What a report is about, worked out from the target
interface Subject {
  ownerType: ReportOwnerType;
  ownerId: string;
  againstUserId: string | null;
  label: string;
  preview?: string | null;
  rating?: number | null;
  conversationId?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const missing = () => new NotFoundException('No resource with that ID');
const own = (what: string) =>
  new BadRequestException(`You can't report your own ${what}`);

const name = (user: Pick<User, 'firstName' | 'lastName'> | null) =>
  [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();

// What the app gets back: never the deadline, the status or what happens next
const view = (report: Report) => ({
  id: report.id,
  targetType: report.targetType,
  targetId: report.targetId,
  listingKind: report.listingKind,
  category: report.category,
  details: report.details,
  createdAt: report.createdAt,
});

// Reports from the app (admin issue #18). A user can report what they can
// see: a listing, a user or store, a message in one of their own chats, or a
// review. Never their own
@Injectable()
export class ReportService {
  constructor(
    @InjectRepository(Report) private readonly reportRepo: Repository<Report>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(ProductStore)
    private readonly productStoreRepo: Repository<ProductStore>,
    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(Conversation)
    private readonly conversationRepo: Repository<Conversation>,
    @InjectRepository(Review) private readonly reviewRepo: Repository<Review>,
  ) {}

  // created is false when the reporter's earlier report on it is still open:
  // that one is returned and nothing new is saved
  async create(dto: CreateReportDto, reporterId: string) {
    if (!CATEGORIES_FOR[dto.targetType].includes(dto.category)) {
      throw new BadRequestException(
        `category must be one of ${CATEGORIES_FOR[dto.targetType].join(', ')} for a ${dto.targetType}`,
      );
    }

    const ownIds = await this.ownIds(reporterId);
    const subject = await this.subjectOf(dto, ownIds);

    const earlier = await this.openReportBy(reporterId, dto);
    if (earlier) return { created: false, data: view(earlier) };

    const recent = await this.reportRepo.countBy({
      reporterId,
      createdAt: MoreThan(new Date(Date.now() - DAY_MS)),
    });
    if (recent >= DAILY_REPORT_LIMIT) {
      throw new HttpException(
        "You've sent a lot of reports today. Try again tomorrow",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const now = new Date();
    try {
      const saved = await this.reportRepo.save(
        this.reportRepo.create({
          reporterId,
          targetType: dto.targetType,
          targetId: dto.targetId,
          listingKind:
            dto.targetType === 'listing' ? (dto.listingKind ?? null) : null,
          category: dto.category,
          details: dto.details ?? null,
          ownerType: subject.ownerType,
          ownerId: subject.ownerId,
          againstUserId: subject.againstUserId,
          conversationId: subject.conversationId ?? null,
          label: subject.label.slice(0, 200),
          preview: subject.preview ?? null,
          rating: subject.rating ?? null,
          status: 'open',
          dueAt: dueAtFor(dto.category, now),
        }),
      );
      return { created: true, data: view(saved) };
    } catch (error) {
      // The same report sent twice at once: the other one was saved
      const again =
        error instanceof QueryFailedError &&
        (error as QueryFailedError & { code?: string }).code === '23505'
          ? await this.openReportBy(reporterId, dto)
          : null;
      if (again) return { created: false, data: view(again) };
      throw error;
    }
  }

  private openReportBy(reporterId: string, dto: CreateReportDto) {
    return this.reportRepo.findOneBy({
      reporterId,
      targetType: dto.targetType,
      targetId: dto.targetId,
      status: 'open',
    });
  }

  // The user and their stores: none of them can be reported by the user
  private async ownIds(userId: string) {
    const [productStores, serviceStores] = await Promise.all([
      this.productStoreRepo.find({ where: { userId }, select: ['id'] }),
      this.serviceStoreRepo.find({
        where: { ownerId: userId },
        select: ['id'],
      }),
    ]);
    return [
      userId,
      ...productStores.map((store) => store.id),
      ...serviceStores.map((store) => store.id),
    ];
  }

  private subjectOf(dto: CreateReportDto, ownIds: string[]): Promise<Subject> {
    switch (dto.targetType) {
      case 'listing':
        return this.listing(
          dto.listingKind as ReportListingKind,
          dto.targetId,
          ownIds,
        );
      case 'user':
        return this.profile(dto.targetId, ownIds);
      case 'message':
        return this.message(dto.targetId, ownIds);
      case 'review':
        return this.review(dto.targetId, ownIds);
    }
  }

  // A listing the reporter can see. One hidden from them answers 404, as its
  // page does
  private async listing(
    kind: ReportListingKind,
    id: string,
    ownIds: string[],
  ): Promise<Subject> {
    const common = ['id', 'ownerSuspended', 'moderationStatus'] as const;
    let found: {
      title: string;
      userId: string | null;
      storeId: string | null;
      listing: Parameters<typeof isPubliclyVisible>[0];
    } | null = null;

    if (kind === 'product') {
      const row = await this.productRepo.findOne({
        where: { id },
        select: [...common, 'name', 'userId', 'storeId'],
      });
      if (row) {
        found = {
          title: row.name,
          userId: row.userId,
          storeId: row.storeId ?? null,
          listing: row,
        };
      }
    } else if (kind === 'service') {
      const row = await this.serviceRepo.findOne({
        where: { id },
        select: [...common, 'title', 'ownerId', 'storeId'],
      });
      if (row) {
        found = {
          title: row.title ?? '',
          userId: row.ownerId ?? null,
          storeId: row.storeId ?? null,
          listing: row,
        };
      }
    } else {
      const row = await this.housingRepo.findOne({
        where: { id },
        select: [...common, 'title', 'userId'],
      });
      if (row) {
        found = {
          title: row.title ?? '',
          userId: row.userId,
          storeId: null,
          listing: row,
        };
      }
    }

    if (!found) throw missing();
    const mine =
      (!!found.userId && ownIds.includes(found.userId)) ||
      (!!found.storeId && ownIds.includes(found.storeId));
    if (mine) throw own('listing');
    if (!isPubliclyVisible(found.listing)) throw missing();

    if (found.storeId) {
      const storeType = kind === 'product' ? 'product-store' : 'service-store';
      const store = await this.party(storeType, found.storeId);
      return {
        ownerType: storeType,
        ownerId: found.storeId,
        againstUserId: store?.userId ?? found.userId,
        label: found.title,
      };
    }
    if (!found.userId) throw missing();
    return {
      ownerType: 'user',
      ownerId: found.userId,
      againstUserId: found.userId,
      label: found.title,
    };
  }

  // A user's profile, or a store's: the id says which
  private async profile(id: string, ownIds: string[]): Promise<Subject> {
    if (ownIds.includes(id))
      throw new BadRequestException("You can't report yourself");
    for (const type of ['user', 'product-store', 'service-store'] as const) {
      const party = await this.party(type, id);
      if (party) {
        return {
          ownerType: type,
          ownerId: id,
          againstUserId: party.userId,
          label: party.name,
        };
      }
    }
    throw missing();
  }

  // A message in one of the reporter's own chats, sent by someone else
  private async message(id: string, ownIds: string[]): Promise<Subject> {
    const message = await this.messageRepo.findOne({
      where: { id },
      select: [
        'id',
        'conversationId',
        'senderId',
        'senderType',
        'content',
        'type',
        'isDeleted',
      ],
    });
    if (!message || message.isDeleted) throw missing();
    const inChat = await this.conversationRepo.exists({
      where: { id: message.conversationId, participants: ArrayOverlap(ownIds) },
    });
    // Someone else's chat answers like a message that doesn't exist
    if (!inChat) throw missing();
    if (ownIds.includes(message.senderId)) throw own('message');

    const sender = await this.party(message.senderType, message.senderId);
    return {
      ownerType: message.senderType,
      ownerId: message.senderId,
      againstUserId: sender?.userId ?? null,
      label: sender?.name || 'Deleted account',
      preview:
        message.content?.trim() ||
        (message.type === MessageType.TEXT ? null : `[${message.type}]`),
      conversationId: message.conversationId,
    };
  }

  // Any review: reviews are public. Not one the reporter or their store wrote
  private async review(id: string, ownIds: string[]): Promise<Subject> {
    const review = await this.reviewRepo.findOne({
      where: { id },
      select: ['id', 'senderId', 'senderType', 'body', 'rating'],
    });
    if (!review) throw missing();
    if (ownIds.includes(review.senderId)) throw own('review');

    const author = await this.party(review.senderType, review.senderId);
    return {
      ownerType: review.senderType,
      ownerId: review.senderId,
      againstUserId: author?.userId ?? null,
      label: author?.name || 'Deleted account',
      preview: review.body?.trim() || null,
      rating: Math.round(Number(review.rating)),
    };
  }

  // A user's or store's name, and the person behind it
  private async party(
    type: ReportOwnerType,
    id: string,
  ): Promise<{ name: string; userId: string | null } | null> {
    if (type === 'user') {
      const user = await this.userRepo.findOne({
        where: { id, isActive: true },
        select: ['id', 'firstName', 'lastName'],
      });
      return user ? { name: name(user), userId: user.id } : null;
    }
    if (type === 'product-store') {
      const store = await this.productStoreRepo.findOne({
        where: { id },
        select: ['id', 'name', 'userId'],
      });
      return store
        ? { name: store.name ?? '', userId: store.userId ?? null }
        : null;
    }
    const store = await this.serviceStoreRepo.findOne({
      where: { id },
      select: ['id', 'name', 'ownerId'],
    });
    return store
      ? { name: store.name ?? '', userId: store.ownerId ?? null }
      : null;
  }
}
