import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '../database/entities/user.entity';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ApplicationsService } from './applications.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { ListApplicationsQueryDto } from './dto/list-applications-query.dto';
import { AssignApplicationDto } from './dto/assign-application.dto';
import { DecisionDto } from './dto/decision.dto';
import { ApplicationResponseDto } from './dto/application-response.dto';
import { PaginatedApplicationsResponseDto } from './dto/paginated-applications-response.dto';
import {
  ApiAuthErrors,
  ApiConflict,
  ApiNotFound,
  ApiSuccessResponse,
  ApiValidationError,
} from '../common/swagger/api-responses.decorators';

@ApiTags('applications')
@ApiBearerAuth('bearer')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.SALES)
  @ApiSuccessResponse(ApplicationResponseDto, {
    status: 201,
    description: 'Application created',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateApplicationDto,
  ): Promise<ApplicationResponseDto> {
    return this.applicationsService.create(actor, dto);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.REVIEWER, UserRole.SALES)
  @ApiSuccessResponse(PaginatedApplicationsResponseDto, {
    description: 'Applications list',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListApplicationsQueryDto,
  ): Promise<PaginatedApplicationsResponseDto> {
    return this.applicationsService.list(actor, query);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.REVIEWER, UserRole.SALES)
  @ApiSuccessResponse(ApplicationResponseDto, {
    description: 'Application details',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  @ApiNotFound()
  findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApplicationResponseDto> {
    return this.applicationsService.findOne(actor, id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.SALES)
  @ApiSuccessResponse(ApplicationResponseDto, {
    description: 'Application updated',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  @ApiNotFound()
  @ApiConflict('Conflict (illegal transition or not editable)')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApplicationDto,
  ): Promise<ApplicationResponseDto> {
    return this.applicationsService.update(actor, id, dto);
  }

  @Post(':id/assign')
  @Roles(UserRole.ADMIN)
  @ApiSuccessResponse(ApplicationResponseDto, {
    description: 'Application assigned',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  @ApiNotFound()
  @ApiConflict('Conflict (illegal transition)')
  assign(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignApplicationDto,
  ): Promise<ApplicationResponseDto> {
    return this.applicationsService.assign(actor, id, dto);
  }

  @Post(':id/decision')
  @Roles(UserRole.ADMIN, UserRole.REVIEWER)
  @ApiSuccessResponse(ApplicationResponseDto, {
    description: 'Decision recorded',
  })
  @ApiValidationError()
  @ApiAuthErrors()
  @ApiNotFound()
  @ApiConflict('Conflict (illegal transition)')
  decide(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionDto,
  ): Promise<ApplicationResponseDto> {
    return this.applicationsService.decide(actor, id, dto);
  }
}
