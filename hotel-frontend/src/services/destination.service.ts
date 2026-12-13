import http from '../api/http';
export const DESTINATION_CATEGORIES = {BEACH:'Biển',MOUNTAIN:'Núi / cao nguyên',CITY:'Thành phố',HERITAGE:'Di sản / văn hóa',RESORT:'Nghỉ dưỡng',OTHER:'Khác'} as const;
export const DESTINATION_STATUSES = {ACTIVE:'Hiển thị',HIDDEN:'Đang ẩn',ARCHIVED:'Lưu trữ'} as const;
export type DestinationCategory = keyof typeof DESTINATION_CATEGORIES;
export type DestinationStatus = keyof typeof DESTINATION_STATUSES;
export interface DestinationInput {
  name:string; slug:string; provinceCode:string; districtCode:string|null; category:DestinationCategory; imageUrl:string|null;
  summary:string; description:string; status:DestinationStatus; featured:boolean; sortOrder:number;
}
export interface PublicDestination extends Omit<DestinationInput,'status'> {
  id:string; provinceName:string; districtName:string|null; activeHotelCount:number;
}
export interface AdminDestination extends PublicDestination {status:DestinationStatus;hotelCount:number;revision:number;updatedAt:string}
export const listPublicDestinations = async (signal?:AbortSignal) => (await http.get<{data:PublicDestination[]}>('/destinations',{signal})).data.data;
export const listAdminDestinations = async (signal?:AbortSignal) => (await http.get<{data:AdminDestination[]}>('/management/destinations',{signal})).data.data;
export const createDestination = async (input:DestinationInput) => (await http.post<{data:AdminDestination;message:string}>('/management/destinations',input)).data;
export const updateDestination = async (id:string,input:DestinationInput,expectedRevision:number) => (await http.patch<{data:AdminDestination;message:string}>(`/management/destinations/${encodeURIComponent(id)}`,{...input,expectedRevision})).data;
export function normalizeDestination(text:string) {return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').trim()}
export function makeDestinationSlug(text:string) {return normalizeDestination(text).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,180).replace(/-+$/g,'')}
