import { Body, Controller, Get, Headers, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser, Roles, type AuthUser } from '../auth/auth.js';
import { BookingsService } from './bookings.service.js';

class CreateBookingDto {
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) roomTypeId: number;
  @ApiProperty({ example: '2026-12-24' }) @IsString() checkIn: string;
  @ApiProperty({ example: '2026-12-27' }) @IsString() checkOut: string;
  @ApiProperty({ example: 2 }) @IsInt() @Min(1) @Max(10) guests: number;
}

class HotelBookingsQuery {
  @ApiPropertyOptional({ example: '2026-12-25', description: 'Only bookings in the hotel on this night' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

@ApiTags('bookings')
@ApiBearerAuth()
@Controller()
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post('bookings')
  @ApiOperation({ summary: 'Book a room. Retrying with the same Idempotency-Key returns the same booking.' })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBookingDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const k = key?.trim();
    const { booking, created } = await this.bookings.create(user, dto, k && k.length <= 100 ? k : undefined);
    res.status(created ? 201 : 200);
    const { userId: _, ...rest } = booking as Record<string, unknown>;
    return rest;
  }

  @Get('bookings')
  mine(@CurrentUser() user: AuthUser) {
    return this.bookings.mine(user);
  }

  @Get('bookings/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.get(user, id);
  }

  @Post('bookings/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.cancel(user, id);
  }

  @Roles('admin')
  @Get('hotels/:id/bookings')
  forHotel(@Param('id', ParseIntPipe) id: number, @Query() q: HotelBookingsQuery) {
    return this.bookings.forHotel(id, q.date);
  }
}


