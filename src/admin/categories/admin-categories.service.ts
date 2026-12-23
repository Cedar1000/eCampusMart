import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsIn, IsOptional } from 'class-validator';
import { Repository } from 'typeorm';
import { ProductCategory } from 'src/product-category/entities/product-category.entity';
import { Product } from 'src/product/entities/product.entity';
import { ServiceCategory } from 'src/service-category/entities/service-category.entity';
import { Service } from 'src/service/entities/service.entity';
import { listEnvelope } from '../admin-query';

const CATEGORY_KINDS = ['product', 'service'] as const;
type CategoryKind = (typeof CATEGORY_KINDS)[number];

export class ListCategoriesDto {
  @IsOptional()
  @IsIn(CATEGORY_KINDS)
  kind?: CategoryKind;
}

export interface CategoryView {
  id: string;
  kind: CategoryKind;
  name: string;
  listingsCount: number;
}

// Product and service categories, by kind then name (listCategories). There
// are few, so the list isn't paged. Housing has house types, not categories
@Injectable()
export class AdminCategoriesService {
  constructor(
    @InjectRepository(ProductCategory)
    private readonly productCategoryRepo: Repository<ProductCategory>,
    @InjectRepository(ServiceCategory)
    private readonly serviceCategoryRepo: Repository<ServiceCategory>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
  ) {}

  async list(dto: ListCategoriesDto) {
    const kinds = CATEGORY_KINDS.filter(
      (kind) => !dto.kind || dto.kind === kind,
    );
    const views = (
      await Promise.all(kinds.map((kind) => this.ofKind(kind)))
    ).flat();
    return listEnvelope(views, views.length, 1, Math.max(views.length, 1));
  }

  private async ofKind(kind: CategoryKind): Promise<CategoryView[]> {
    const options = {
      select: { id: true, name: true },
      order: { name: 'ASC' as const },
    };
    const found: Promise<{ id: string; name: string }[]> =
      kind === 'product'
        ? this.productCategoryRepo.find(options)
        : this.serviceCategoryRepo.find(options);
    const [categories, counts] = await Promise.all([
      found,
      this.listingCounts(
        kind === 'product' ? this.productRepo : this.serviceRepo,
      ),
    ]);
    return categories.map((category) => ({
      id: category.id,
      kind,
      name: category.name,
      listingsCount: counts.get(category.id) ?? 0,
    }));
  }

  private async listingCounts(repo: Repository<Product> | Repository<Service>) {
    const rows: { categoryId: string; count: string }[] = await (
      repo as Repository<Product>
    )
      .createQueryBuilder('listing')
      .select('listing.categoryId', 'categoryId')
      .addSelect('COUNT(*)', 'count')
      .where('listing.categoryId IS NOT NULL')
      .groupBy('listing.categoryId')
      .getRawMany();
    return new Map(rows.map((row) => [row.categoryId, Number(row.count)]));
  }
}
