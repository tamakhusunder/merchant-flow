import { Injectable } from '@nestjs/common';
import { User } from '../database/entities/user.entity';
import { UsersRepository } from './users.repository';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  findByEmailWithPassword(email: string): Promise<User | null> {
    return this.usersRepository.findByEmailWithPassword(email);
  }

  findActiveById(id: string): Promise<User | null> {
    return this.usersRepository.findActiveById(id);
  }
}
