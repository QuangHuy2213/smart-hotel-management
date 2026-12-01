import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AmenitiesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return this.prisma.amenity.findMany({
      orderBy: [
        {
          category: 'asc',
        },
        {
          name: 'asc',
        },
      ],
      select: {
        id: true,
        code: true,
        name: true,
        icon: true,
        category: true,
        _count: {
          select: {
            hotels: true,
            roomTypes: true,
          },
        },
      },
    });
  }
}