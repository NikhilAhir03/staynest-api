import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateHotelDto {
  @ApiProperty({ example: 'Sea Breeze Residency' }) @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ example: 'Goa' }) @IsString() @MinLength(2) @MaxLength(80) city: string;
  @ApiPropertyOptional({ example: 'Calangute Beach Road' }) @IsOptional() @IsString() @MaxLength(200) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class CreateRoomTypeDto {
  @ApiProperty({ example: 'Deluxe Sea View' }) @IsString() @MinLength(2) @MaxLength(80) name: string;
  @ApiProperty({ example: 2 }) @IsInt() @Min(1) @Max(10) capacity: number;
  @ApiProperty({ example: 450000, description: 'Price per night in minor units (paise for INR)' })
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  pricePerNight: number;
  @ApiPropertyOptional({ example: 'INR' }) @IsOptional() @IsIn(['INR', 'USD', 'EUR']) currency?: string;
  @ApiPropertyOptional({ example: ['wifi', 'breakfast'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  amenities?: string[];
}

export class AddRoomsDto {
  @ApiProperty({ example: ['101', '102', '103'] })
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(/^[A-Za-z0-9-]{1,10}$/, { each: true, message: 'Room numbers must be 1-10 letters, digits or dashes' })
  numbers: string[];
}

export class StayQueryDto {
  @ApiProperty({ example: '2026-12-24' }) @IsString() checkIn: string;
  @ApiProperty({ example: '2026-12-27' }) @IsString() checkOut: string;
  @ApiPropertyOptional({ example: 2 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) guests?: number;
}

export class SearchHotelsDto extends StayQueryDto {
  @ApiPropertyOptional({ example: 'Goa' }) @IsOptional() @IsString() @MaxLength(80) city?: string;
}
