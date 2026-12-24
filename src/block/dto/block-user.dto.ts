import { IsUUID } from 'class-validator';

// POST /blocks
export class BlockUserDto {
  // A user's id, or a product or service store's id
  @IsUUID()
  targetId!: string;
}
