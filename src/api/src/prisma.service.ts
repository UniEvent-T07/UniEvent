import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { databaseContext } from './demo/database-context.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  readonly primary: PrismaClient;

  constructor(@Inject(ConfigService) config: ConfigService) {
    super({
      adapter: new PrismaPg({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
      }),
    });
    this.primary = this;
    // Keep the existing F01-F08 services and their SQL on the same request DB.
    // Authentication and the demo registry explicitly use the primary client.
    return new Proxy(this, {
      get: (target, property) => {
        const client = property === 'primary' || property === 'onModuleInit' || property === 'onModuleDestroy'
          ? target : databaseContext.getStore()?.client ?? target;
        const value: unknown = Reflect.get(client, property, client);
        return typeof value === 'function' ? value.bind(client) : value;
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
