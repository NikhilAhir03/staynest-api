import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../auth/auth.js';
import { AddRoomsDto, CreateHotelDto, CreateRoomTypeDto, SearchHotelsDto, StayQueryDto } from './hotels.dto.js';
import { HotelsService } from './hotels.service.js';

@ApiTags('hotels')
@Controller()
export class HotelsController {
  constructor(private readonly hotels: HotelsService) {}

  @Public()
  @Get('hotels')
  @ApiOperation({ summary: 'Hotels with free rooms for the dates (optionally in a city), cheapest first' })
  search(@Query() q: SearchHotelsDto) {
    return this.hotels.search(q);
  }

  @Public()
  @Get('hotels/:id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.hotels.get(id);
  }

  @Public()
  @Get('hotels/:id/availability')
  @ApiOperation({ summary: 'Room types with free rooms and total price for a stay' })
  availability(@Param('id', ParseIntPipe) id: number, @Query() q: StayQueryDto) {
    return this.hotels.availability(id, q);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('hotels')
  create(@Body() dto: CreateHotelDto) {
    return this.hotels.create(dto);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('hotels/:id/room-types')
  addRoomType(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateRoomTypeDto) {
    return this.hotels.addRoomType(id, dto);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('room-types/:id/rooms')
  addRooms(@Param('id', ParseIntPipe) id: number, @Body() dto: AddRoomsDto) {
    return this.hotels.addRooms(id, dto);
  }
}
