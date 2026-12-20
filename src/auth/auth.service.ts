import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { ApiException, ErrorCode } from '../common/errors/api.exception';
import { DUMMY_HASH, verifyPassword } from '../common/security/password';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { LoginResponseDto } from './dto/login-response.dto';
import { JwtPayload } from './interfaces/jwt-payload.interface';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.usersService.findByEmailWithPassword(email);

    if (!user) {
      await verifyPassword(dto.password, DUMMY_HASH);
      throw invalidCredentials();
    }

    if (!user.passwordHash) {
      throw new Error('User password hash was not selected');
    }

    const passwordMatches = await verifyPassword(
      dto.password,
      user.passwordHash,
    );

    if (!user.isActive || !passwordMatches) {
      throw invalidCredentials();
    }

    const payload: JwtPayload = { sub: user.id, role: user.role };
    const expiresIn = this.configService.get<string>('JWT_EXPIRES_IN') ?? '1h';
    const accessToken = await this.jwtService.signAsync(payload, {
      expiresIn: expiresIn as JwtSignOptions['expiresIn'],
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }
}

function invalidCredentials(): ApiException {
  return new ApiException(
    'Invalid email or password',
    HttpStatus.UNAUTHORIZED,
    ErrorCode.INVALID_CREDENTIALS,
  );
}
