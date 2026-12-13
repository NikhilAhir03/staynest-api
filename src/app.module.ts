import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard, Public } from './auth/auth.js';
import { BookingsController } from './bookings/bookings.controller.js';
import { BookingsService } from './bookings/bookings.service.js';
import { DatabaseModule } from './database/database.module.js';
import { DatabaseService } from './database/database.service.js';
import { HotelsController } from './hotels/hotels.controller.js';
import { HotelsService } from './hotels/hotels.service.js';

@Controller()
class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @Get('health')
  async health() {
    if (!(await this.db.ping())) throw new ServiceUnavailableException({ status: 'degraded', database: false });
    return { status: 'ok', database: true };
  }
}

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET ?? '';
  if (process.env.NODE_ENV === 'production' && secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  return secret || 'dev-only-secret-dev-only-secret-dev';
}

@Module({
  imports: [
    DatabaseModule,
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({ secret: jwtSecret(), signOptions: { expiresIn: '7d' } }),
    }),
  ],
  controllers: [HealthController, AuthController, HotelsController, BookingsController],
  providers: [HotelsService, BookingsService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
