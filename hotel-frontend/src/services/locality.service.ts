import http from '../api/http';
export type LocalityKind = 'provinces' | 'districts';
export type LocalityRow = {code:string;name:string;provinceCode:string|null;provinceName:string|null;hotelCount:number;destinationCount:number;districtCount:number;hasCenter:boolean};
export type LocalityList = {provinces:LocalityRow[];districts:LocalityRow[]};
export const listLocalities = async (signal?:AbortSignal) => (await http.get<LocalityList>('/management/locations',{signal})).data;
export const createLocality = async (kind:LocalityKind,input:{code:string;name:string;provinceCode?:string}) => (await http.post<{data:LocalityRow;message:string}>(`/management/locations/${kind}`,input)).data;
export const renameLocality = async (kind:LocalityKind,row:LocalityRow,name:string) => (await http.patch<{data:LocalityRow;message:string}>(`/management/locations/${kind}/${encodeURIComponent(row.code)}`,{name,expectedName:row.name})).data;
export const deleteLocality = async (kind:LocalityKind,row:LocalityRow) => (await http.delete<{message:string}>(`/management/locations/${kind}/${encodeURIComponent(row.code)}`,{data:{expectedName:row.name}})).data;
