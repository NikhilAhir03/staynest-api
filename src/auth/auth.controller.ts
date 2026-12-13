import { Body, ConflictException, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { DatabaseService } from '../database/database.service.js';
import { CurrentUser, Public, type AuthUser, type Role } from './auth.js';

class RegisterDto {
  @ApiProperty({ example: 'asha@example.com' }) @IsEmail() email: string;
  @ApiProperty({ example: 'Asha Verma' }) @IsString() @MinLength(1) @MaxLength(80) name: string;
  @ApiProperty({ example: 'correct-horse-battery' }) @IsString() @MinLength(8) @MaxLength(200) password: string;
}

class LoginDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() password: string;
}

type UserRow = { id: number; email: string; name: string; role: Role; password_hash: string };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  private async session(u: Omit<UserRow, 'password_hash'>) {
    return {
      token: await this.jwt.signAsync({ sub: String(u.id), role: u.role }),
      user: { id: u.id, email: u.email, name: u.name, role: u.role },
    };
  }

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    try {
      const { rows } = await this.db.query<UserRow>(
        `INSERT INTO users (email, name, password_hash) VALUES (lower($1), $2, $3)
         RETURNING id, email, name, role`,
        [dto.email, dto.name.trim(), await bcrypt.hash(dto.password, 10)],
      );
      return this.session(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException('An account with that email already exists');
      throw err;
    }
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto) {
    const { rows } = await this.db.query<UserRow>('SELECT * FROM users WHERE email = lower($1)', [dto.email]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(dto.password, user.password_hash))) {
      throw new UnauthorizedException('Wrong email or password');
    }
    return this.session(user);
  }

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() current: AuthUser) {
    const { rows } = await this.db.query('SELECT id, email, name, role FROM users WHERE id = $1', [current.id]);
    if (!rows[0]) throw new UnauthorizedException('Please sign in');
    return { user: rows[0] };
  }
}
