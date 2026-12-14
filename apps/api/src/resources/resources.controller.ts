import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import { ErrorResponseDto } from '../common/errors/error-response.dto';
import { AvailabilityDto, AvailabilityQuery } from './dto/availability.dto';
import { CreateResourceDto } from './dto/create-resource.dto';
import { ListResourcesQuery } from './dto/list-resources.query';
import { ResourceDto, ResourcePageDto } from './dto/resource.dto';
import { UpdateResourceDto } from './dto/update-resource.dto';
import { ResourcesService } from './resources.service';

@ApiTags('resources')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Controller('resources')
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Get()
  @ApiOperation({
    summary: 'List resources, ordered by name (cursor pagination)',
    description: 'Users see active resources only; admins may pass includeInactive=true.',
  })
  @ApiOkResponse({ type: ResourcePageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR | INVALID_CURSOR' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'includeInactive by a non-admin' })
  list(@Query() query: ListResourcesQuery, @CurrentUser() user: AuthUser): Promise<ResourcePageDto> {
    return this.resources.list(query, user);
  }

  @Get(':id')
  @ApiOkResponse({ type: ResourceDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Unknown, or deactivated and caller is not an admin' })
  async get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<ResourceDto> {
    return ResourceDto.from(await this.resources.getVisible(id, user));
  }

  @Get(':id/availability')
  @ApiOperation({
    summary: 'All 15-minute slots of one working day with their status',
    description:
      '`date` is a day in the resource time zone. Slots are real 15-minute intervals: on DST days ' +
      'the working day is shorter or longer, and local labels may skip or repeat.',
  })
  @ApiOkResponse({ type: AvailabilityDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR' })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  availability(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AvailabilityQuery,
    @CurrentUser() user: AuthUser,
  ): Promise<AvailabilityDto> {
    return this.resources.availability(id, query.date, user);
  }

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a resource (admin)' })
  @ApiCreatedResponse({ type: ResourceDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR' })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  async create(@Body() dto: CreateResourceDto, @CurrentUser() user: AuthUser): Promise<ResourceDto> {
    return ResourceDto.from(await this.resources.create(dto, user));
  }

  @Patch(':id')
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Update a resource (admin)',
    description:
      'isActive=false deactivates the resource and atomically cancels its bookings that have not started yet.',
  })
  @ApiOkResponse({ type: ResourceDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR' })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateResourceDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ResourceDto> {
    const { resource } = await this.resources.update(id, dto, user);
    return ResourceDto.from(resource);
  }
}
