import { Column, Entity, PrimaryColumn } from 'typeorm';

// The force-update and maintenance switches (admin issue #27). One row, id
// "app"; until a super-admin sets them, nothing is forced and maintenance is
// off
@Entity('app_config')
export class AppConfig {
  @PrimaryColumn({ type: 'varchar' })
  id: string;

  // The oldest app version allowed to keep working; the app asks older
  // versions to update
  @Column({ type: 'varchar', default: '0.0.0' })
  minIos: string;

  @Column({ type: 'varchar', default: '0.0.0' })
  minAndroid: string;

  // While on, the app shows the maintenance screen and the API refuses app
  // calls with 503 MAINTENANCE
  @Column({ default: false })
  maintenanceEnabled: boolean;

  @Column({ type: 'varchar', length: 240, nullable: true })
  maintenanceMessage: string | null;

  // A message shown at the top of the app, for everyone or some campuses
  @Column({ type: 'varchar', length: 240, nullable: true })
  bannerMessage: string | null;

  // Empty: every campus
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  bannerCampusIds: string[];

  @Column({ type: 'uuid', nullable: true })
  updatedById: string | null;

  @Column({ type: 'varchar', nullable: true })
  updatedByName: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  updatedAt: Date | null;
}
