import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { CampusLocation } from 'src/campus-location/entities/campus-location.entity';
import { containing, listEnvelope } from '../admin-query';

export class ListCampusesDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

// Every campus, by name, for the campus filter on every list (listCampuses).
// There are few, so the list isn't paged
@Injectable()
export class AdminCampusesService {
  constructor(
    @InjectRepository(Campus) private readonly campusRepo: Repository<Campus>,
    @InjectRepository(CampusLocation)
    private readonly locationRepo: Repository<CampusLocation>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
  ) {}

  async list(dto: ListCampusesDto) {
    const term = dto.search?.trim();
    const campuses = await this.campusRepo.find({
      where: term
        ? [{ name: containing(term) }, { abbreviation: containing(term) }]
        : {},
      order: { name: 'ASC' },
    });

    const [locations, users] = await Promise.all([
      this.countBy(this.locationRepo, campuses),
      this.countBy(this.userRepo, campuses),
    ]);

    return listEnvelope(
      campuses.map((campus) => ({
        id: campus.id,
        name: campus.name,
        abbreviation: campus.abbreviation,
        type: campus.type ?? null,
        state: campus.state ?? null,
        logo: campus.logo ?? null,
        locationsCount: locations.get(campus.id) ?? 0,
        usersCount: users.get(campus.id) ?? 0,
      })),
      campuses.length,
      1,
      Math.max(campuses.length, 1),
    );
  }

  private async countBy(
    repo: Repository<CampusLocation> | Repository<User>,
    campuses: Campus[],
  ) {
    if (!campuses.length) return new Map<string, number>();
    const rows: { campusId: string; count: string }[] = await (
      repo as Repository<User>
    )
      .createQueryBuilder('row')
      .select('row.campusId', 'campusId')
      .addSelect('COUNT(*)', 'count')
      .where('row.campusId IN (:...ids)', { ids: campuses.map((c) => c.id) })
      .groupBy('row.campusId')
      .getRawMany();
    return new Map(rows.map((row) => [row.campusId, Number(row.count)]));
  }
}
