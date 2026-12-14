import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../common/auth/roles.decorator';
import { ErrorResponseDto } from '../common/errors/error-response.dto';
import { UtilizationQuery, UtilizationReportDto } from './dto/utilization.dto';
import { MAX_REPORT_DAYS, ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@ApiForbiddenResponse({ type: ErrorResponseDto })
@Controller('reports')
@Roles('ADMIN')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('utilization')
  @ApiOperation({
    summary: 'Utilization per resource over [from, to) (admin, raw SQL: CTE + RANK)',
    description:
      'Bookings partly outside the period count only inside it. Working hours are taken in each ' +
      `resource's own time zone. The period may span at most ${MAX_REPORT_DAYS} days.`,
  })
  @ApiOkResponse({ type: UtilizationReportDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_ERROR' })
  utilization(@Query() query: UtilizationQuery): Promise<UtilizationReportDto> {
    return this.reports.utilization(query.from, query.to);
  }
}
