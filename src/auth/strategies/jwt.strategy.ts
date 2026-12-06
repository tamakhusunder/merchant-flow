import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ApiException, ErrorCode } from '../../common/errors/api.exception';
import { UserRole } from '../../database/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: unknown): Promise<AuthenticatedUser> {
    if (!isJwtPayload(payload)) {
      throw unauthorized();
    }

    const user = await this.usersService.findActiveById(payload.sub);

    // A role mismatch means the token is stale (role changed) or tampered.
    if (!user || user.role !== payload.role) {
      throw unauthorized();
    }

    return {
      sub: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    };
  }
}

function unauthorized(): ApiException {
  return new ApiException(
    'Unauthorized',
    HttpStatus.UNAUTHORIZED,
    ErrorCode.UNAUTHORIZED,
  );
}

function isJwtPayload(value: unknown): value is JwtPayload {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  const { sub, role } = value as Record<string, unknown>;

  return (
    typeof sub === 'string' &&
    UUID_PATTERN.test(sub) &&
    typeof role === 'string' &&
    (Object.values(UserRole) as string[]).includes(role)
  );
}
