import { Controller, Get, Param } from '@nestjs/common';
import { LocationsService } from './locations.service.js';

@Controller('locations')
export class LocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get('provinces')
  findAllProvinces() {
    return this.locationsService.findAllProvinces();
  }

  @Get('provinces/:provinceCode/districts')
  findDistrictsByProvince(
    @Param('provinceCode') provinceCode: string,
  ) {
    return this.locationsService.findDistrictsByProvince(provinceCode);
  }
}