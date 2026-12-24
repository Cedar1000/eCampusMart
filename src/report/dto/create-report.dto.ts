import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  REPORT_CATEGORIES,
  REPORT_LISTING_KINDS,
  REPORT_TARGET_TYPES,
} from '../report-rules';
import type {
  ReportCategory,
  ReportListingKind,
  ReportTargetType,
} from '../report-rules';

// POST /reports
export class CreateReportDto {
  @IsIn(REPORT_TARGET_TYPES)
  targetType!: ReportTargetType;

  // The listing, the user or store, the chat message or the review
  @IsUUID()
  targetId!: string;

  // Required for a listing: which kind it is
  @ValidateIf((dto: CreateReportDto) => dto.targetType === 'listing')
  @IsIn(REPORT_LISTING_KINDS)
  listingKind?: ReportListingKind;

  @IsIn(REPORT_CATEGORIES)
  category!: ReportCategory;

  // An optional note; blank counts as none
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(1000)
  details?: string;
}
