import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

export type Role = 'guest' | 'admin';
export interface AuthUser {
  id: number;
  role: Role;
}

const IS_PUBLIC = 'isPublic';
const ROLES = 'roles';

/** Route needs no token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route needs one of these roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
/** Injects the signed-in user. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user,
);

/** Global guard: every route requires a valid JWT unless marked @Public(); @Roles() adds a role check. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.header('authorization') ?? '';
    if (!header.startsWith('Bearer ')) throw new UnauthorizedException('Please sign in');

    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; role: Role }>(header.slice(7));
      req.user = { id: Number(payload.sub), role: payload.role };
    } catch {
      throw new UnauthorizedException('Your session has expired. Please sign in again');
    }

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (roles?.length && !roles.includes(req.user.role)) {
      throw new ForbiddenException('You do not have permission to do that');
    }
    return true;
  }
}
