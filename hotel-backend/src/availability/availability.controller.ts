import {
  Controller,
  Get,
  Query,
} from '@nestjs/common';
import { AvailabilityService } from './availability.service.js';
import { SearchAvailabilityDto } from './dto/search-availability.dto.js';

@Controller('availability')
export class AvailabilityController {
  constructor(
    private readonly availabilityService: AvailabilityService,
  ) {}

  @Get('search')
  search(@Query() query: SearchAvailabilityDto) {
    return this.availabilityService.search(query);
  }
}