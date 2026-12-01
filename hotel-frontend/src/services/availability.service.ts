import http from '../api/http';
import type {
  AvailabilityResponse,
  SearchAvailabilityParams,
} from '../types/availability.types';

export async function searchAvailability(
  params: SearchAvailabilityParams,
): Promise<AvailabilityResponse> {
  const response =
    await http.get<AvailabilityResponse>(
      '/availability/search',
      {
        params,
      },
    );

  return response.data;
}