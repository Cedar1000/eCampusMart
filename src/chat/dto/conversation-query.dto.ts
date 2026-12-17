import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const POSITIVE_INT = /^[1-9]\d*$/;

// GET /chat/conversations/:participantId. Only these are accepted: anything
// else is a 400, instead of being read as a column to filter on (a 500)
export class ConversationQueryDto {
  // Matches the other participant's name (user or store) and the last
  // message's text, ignoring case
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Matches(POSITIVE_INT, { message: 'page must be a whole number from 1' })
  page?: string;

  @IsOptional()
  @Matches(POSITIVE_INT, { message: 'limit must be a whole number from 1' })
  limit?: string;

  @IsOptional()
  @IsIn(['desc-updatedAt', 'asc-updatedAt', 'desc-createdAt', 'asc-createdAt'])
  sort?: string;

  @IsOptional()
  @IsIn(['lastMessage'])
  relations?: string;
}
