import { Column, Entity, PrimaryColumn } from 'typeorm';

// The listing fees, in kobo (admin issue #24). One row, id "listing"; until a
// super-admin changes them, the defaults in fees.constants apply
@Entity('fee_settings')
export class FeeSettings {
  @PrimaryColumn({ type: 'varchar' })
  id: string;

  @Column({ type: 'int' })
  productPerUnit: number;

  @Column({ type: 'int' })
  servicePerListing: number;

  @Column({ type: 'int' })
  housingPerListing: number;

  @Column({ type: 'uuid', nullable: true })
  updatedById: string | null;

  @Column({ type: 'varchar', nullable: true })
  updatedByName: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  updatedAt: Date | null;
}
