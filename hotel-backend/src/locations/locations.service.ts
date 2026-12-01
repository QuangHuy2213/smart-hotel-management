import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class LocationsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAllProvinces() {
    return this.prisma.province.findMany({
      orderBy: {
        name: 'asc',
      },
      select: {
        code: true,
        name: true,
        _count: {
          select: {
            districts: true,
            hotels: true,
          },
        },
      },
    });
  }

  async findDistrictsByProvince(provinceCode: string) {
    const province = await this.prisma.province.findUnique({
      where: {
        code: provinceCode,
      },
      select: {
        code: true,
        name: true,
      },
    });

    if (!province) {
      throw new NotFoundException(
        `Không tìm thấy tỉnh/thành có mã ${provinceCode}`,
      );
    }

    const districts = await this.prisma.district.findMany({
      where: {
        provinceCode,
      },
      orderBy: {
        name: 'asc',
      },
      select: {
        code: true,
        name: true,
        provinceCode: true,
        _count: {
          select: {
            hotels: true,
          },
        },
      },
    });

    return {
      province,
      districts,
    };
  }
}