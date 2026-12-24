import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AppConfig } from './entities/app-config.entity';

export const APP_CONFIG_ID = 'app';

export const DEFAULT_APP_CONFIG: AppConfig = {
  id: APP_CONFIG_ID,
  minIos: '0.0.0',
  minAndroid: '0.0.0',
  maintenanceEnabled: false,
  maintenanceMessage: null,
  bannerMessage: null,
  bannerCampusIds: [],
  updatedById: null,
  updatedByName: null,
  updatedAt: null,
};

// Every app request checks maintenance, so the switches are kept for a few
// seconds instead of read each time. A change shows within that time
const CACHE_MS = 5000;

// The switches (admin issue #27)
@Injectable()
export class AppConfigService {
  private cached: { config: AppConfig; at: number } | null = null;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // Straight from the database, for the admin back office
  async read(manager: EntityManager = this.dataSource.manager) {
    return (
      (await manager.findOneBy(AppConfig, { id: APP_CONFIG_ID })) ?? {
        ...DEFAULT_APP_CONFIG,
      }
    );
  }

  // For the app and the maintenance check
  async current() {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) {
      return this.cached.config;
    }
    const config = await this.read();
    this.cached = { config, at: Date.now() };
    return config;
  }

  // After a change, so this server sees it at once
  forget() {
    this.cached = null;
  }
}

// What the app reads (GET /app-config) and the contract's AppConfig
export const appConfigView = (config: AppConfig) => ({
  minAppVersion: { ios: config.minIos, android: config.minAndroid },
  maintenance: {
    enabled: config.maintenanceEnabled,
    message: config.maintenanceMessage,
  },
  banner: config.bannerMessage
    ? { message: config.bannerMessage, campusIds: config.bannerCampusIds }
    : null,
  updatedAt: config.updatedAt,
});
