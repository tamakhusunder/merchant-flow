import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MerchantApplication } from '../database/entities/merchant-application.entity';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';
import { ApplicationsRepository } from './applications.repository';
import { UsersModule } from '../users/users.module';
import { ApplicationPolicyModule } from '../authorization/application-policy.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([MerchantApplication]),
    UsersModule,
    ApplicationPolicyModule,
  ],
  controllers: [ApplicationsController],
  providers: [ApplicationsService, ApplicationsRepository],
})
export class ApplicationsModule {}
