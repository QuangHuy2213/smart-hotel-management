import http from '../api/http';
import type { ApiPage } from './experience.service';
export type RangeQuery = { from: string; to: string; hotelId?: string };
export interface ReportDay {
  day: string;
  received: string;
  refunded: string;
  netCollected: string;
  roomCollected: string;
  serviceCollected: string;
  surchargeCollected: string;
  roomRevenue: string;
  roomNights: number;
  capacity: number;
  occupancy: number | null;
  adr: string | null;
  revpar: string | null;
}
export interface BusinessReport {
  criteria: RangeQuery & { timeZone: string };
  summary: Omit<ReportDay, 'day'> & {
    effectiveCommission: string;
    bookingsCreated: number;
  };
  data: ReportDay[];
  bookings: { status: string; count: number }[];
  hotels: {
    id: string;
    name: string;
    received: string;
    refunded: string;
    netCollected: string;
  }[];
  notes: string[];
  generatedAt: string;
}
export const getBusinessReport = async (query: RangeQuery, signal?: AbortSignal) =>
  (await http.get<BusinessReport>('/reports', { params: query, signal })).data;
export async function downloadBusinessReport(query: RangeQuery) {
  const response = await http.get<Blob>('/reports/excel', {
    params: query,
    responseType: 'blob',
  });
  const url = URL.createObjectURL(response.data),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `Smart-Hotel-${query.from}-${query.to}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export interface RecommendedHotel {
  id: string;
  name: string;
  slug: string;
  starRating: number;
  averageRating: string;
  reviewCount: number;
  addressLine: string;
  provinceName: string;
  provinceCode: string;
  thumbnailUrl: string | null;
  startingPrice: string;
  roomTypeId: string;
  score: number;
  reasons: string[];
}
export interface RecommendationsResponse {
  data: RecommendedHotel[];
  personalized: boolean;
  enabled: boolean;
  modelVersion: string;
  method: string;
  candidateCount: number;
  signalCount: number;
  note: string;
}
export const getRecommendations = async (
  query: { limit?: number; provinceCode?: string; minPrice?: number; maxPrice?: number },
  signal?: AbortSignal,
) =>
  (await http.get<RecommendationsResponse>('/recommendations', { params: query, signal }))
    .data;
export const saveRecommendationPreference = async (enabled: boolean) =>
  (
    await http.patch<{ message: string; enabled: boolean }>(
      '/recommendations/preferences',
      { enabled },
    )
  ).data;
export interface LoyaltyHotel {
  id: string;
  name: string;
  slug: string;
  loyaltyMaxDiscountPercent: number;
}
export interface LoyaltyPolicy {
  message: string;
  enabled: boolean;
  maxDiscountPercent: number;
}
export interface LoyaltyEntry {
  id: string;
  delta: number;
  kind: string;
  description: string;
  createdAt: string;
}
export interface Redemption {
  id: string;
  hotelId: string;
  hotelName: string;
  hotelSlug: string;
  points: number;
  code: string;
  discount: string;
  minSubtotal: string;
  expiresAt: string;
  cancelledAt: string | null;
  isActive: boolean;
}
export interface LoyaltyWallet extends ApiPage<LoyaltyEntry> {
  balance: number;
  lifetime: number;
  tier: string;
  nextTier: { name: string; remaining: number } | null;
  rules: {
    earnPerVnd: number;
    maximumPerBooking: number;
    pointsPerReward: number;
    rewardValueVnd: number;
    validDays: number;
  };
  redemptions: Redemption[];
}
export const getLoyaltyWallet = async (page: number, signal?: AbortSignal) =>
  (await http.get<LoyaltyWallet>('/loyalty/me', { params: { page }, signal })).data;
export const getLoyaltyHotels = async (signal?: AbortSignal) =>
  (await http.get<{ data: LoyaltyHotel[] }>('/loyalty/hotels', { signal })).data;
export const redeemLoyalty = async (values: {
  requestId: string;
  hotelId: string;
  points: number;
}) =>
  (await http.post<{ message: string; code: string }>('/loyalty/redeem', values)).data;
export const cancelLoyaltyRedemption = async (id: string) =>
  (
    await http.patch<{ message: string }>(
      `/loyalty/redemptions/${encodeURIComponent(id)}/cancel`,
    )
  ).data;
export const getLoyaltyPolicy = async (id: string, signal?: AbortSignal) =>
  (
    await http.get<LoyaltyPolicy>(`/loyalty/hotels/${encodeURIComponent(id)}/policy`, {
      signal,
    })
  ).data;
export const saveLoyaltyPolicy = async (
  id: string,
  values: { enabled: boolean; maxDiscountPercent: number },
) =>
  (
    await http.patch<LoyaltyPolicy>(
      `/loyalty/hotels/${encodeURIComponent(id)}/policy`,
      values,
    )
  ).data;
export type AccountStatus = 'ACTIVE' | 'INACTIVE' | 'BANNED';
export type AccountRole = 'ADMIN' | 'STAFF' | 'CUSTOMER';
export interface ManagedUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: AccountRole;
  status: AccountStatus;
  emailVerifiedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  _count: { bookings: number; partnerMemberships: number };
}
export const getManagedUsers = async (
  query: { page: number; search?: string; role?: AccountRole; status?: AccountStatus },
  signal?: AbortSignal,
) =>
  (await http.get<ApiPage<ManagedUser>>('/management/users', { params: query, signal }))
    .data;
export const changeManagedUserStatus = async (
  id: string,
  status: AccountStatus,
  reason: string,
) =>
  (
    await http.patch<{ message: string }>(
      `/management/users/${encodeURIComponent(id)}/status`,
      { status, reason },
    )
  ).data;
export interface TeamInvitation {
  id: string;
  partnerId: string;
  recipientId: string;
  email: string;
  position: string;
  state: string;
  hotelIds: string[];
  expiresAt: string;
  createdAt: string;
  hotels?: { id: string; name: string }[];
}
export interface HotelTeam {
  hotel: { id: string; name: string; partnerId: string | null };
  data: {
    id: string;
    userId: string;
    position: string | null;
    isActive: boolean;
    membershipActive: boolean;
    createdAt: string;
    user: { id: string; email: string; fullName: string; role: string; status: string };
  }[];
  invitations: TeamInvitation[];
}
export const getHotelTeam = async (hotelId: string, signal?: AbortSignal) =>
  (await http.get<HotelTeam>('/team', { params: { hotelId }, signal })).data;
export const inviteTeamMember = async (input: {
  hotelId: string;
  email: string;
  position: string;
}) => (await http.post<{ message: string }>('/team/invitations', input)).data;
export const getMyTeamInvitations = async (signal?: AbortSignal) =>
  (
    await http.get<{ emailVerified: boolean; data: TeamInvitation[] }>(
      '/team/invitations/mine',
      { signal },
    )
  ).data;
export const decideTeamInvitation = async (
  id: string,
  action: 'ACCEPT' | 'REJECT' | 'REVOKE',
) =>
  (
    await http.patch<{ message: string; requiresLogin: boolean }>(
      `/team/invitations/${encodeURIComponent(id)}`,
      { action },
    )
  ).data;
export const revokeTeamAccess = async (
  kind: 'assignments' | 'memberships',
  values: { hotelId: string; userId: string; reason: string },
) => (await http.patch<{ message: string }>(`/team/${kind}/revoke`, values)).data;
export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string;
  hotelId: string | null;
  beforeData: unknown;
  afterData: unknown;
  createdAt: string;
}
export const getBusinessAudits = async (
  query: RangeQuery & { page: number; action?: string; actorId?: string },
  signal?: AbortSignal,
) =>
  (
    await http.get<ApiPage<AuditEntry> & { note: string }>('/management/audits', {
      params: query,
      signal,
    })
  ).data;
export interface QualityReview {
  id: string;
  rating: number;
  content: string;
  title: string | null;
  status: string;
  replyContent: string | null;
  repliedAt: string | null;
  replyRevision: number;
  updatedAt: string;
  createdAt: string;
  hotel: { id: string; name: string };
  user: { fullName: string };
  analysis: { sentimentLabel: string; sentimentScore: number; topics: string[] };
}
export interface QualityResponse extends ApiPage<QualityReview> {
  summary: {
    total: number;
    analyzed: number;
    average: number;
    positive: number;
    negative: number;
    neutral: number;
    unanswered: number;
    sampled: boolean;
    topics: { name: string; count: number; negative: number }[];
  };
  method: string;
}
export const getQualityReport = async (
  query: RangeQuery & { page: number; unanswered?: string; rating?: number },
  signal?: AbortSignal,
) =>
  (await http.get<QualityResponse>('/management/quality', { params: query, signal }))
    .data;
export const replyToReview = async (
  id: string,
  values: { content: string; expectedRevision: number; expectedUpdatedAt: string },
) =>
  (
    await http.patch<{ message: string }>(
      `/management/quality/${encodeURIComponent(id)}/reply`,
      values,
    )
  ).data;
export const requestPasswordReset = async (email: string) =>
  (await http.post<{ message: string }>('/auth/security/forgot-password', { email }))
    .data;
export const resetAccountPassword = async (token: string, newPassword: string) =>
  (
    await http.post<{ message: string }>('/auth/security/reset-password', {
      token,
      newPassword,
    })
  ).data;
export const verifyAccountEmail = async (token: string) =>
  (await http.post<{ message: string }>('/auth/security/verify-email', { token })).data;
export const requestAccountVerification = async () =>
  (await http.post<{ message: string }>('/auth/security/resend-verification')).data;