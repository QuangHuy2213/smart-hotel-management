// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import http from '../src/api/http';
import { useAuthStore } from '../src/stores/auth.store';
import { ProtectedRoute } from '../src/components/ProtectedRoute';
import HotelsPage from '../src/admin/pages/HotelsPage';
import RoomTypesPage from '../src/admin/pages/RoomTypesPage';
import RoomsPage from '../src/admin/pages/RoomsPage';
import PaymentsPage from '../src/admin/pages/PaymentsPage';
import BookingDetailsPanel from '../src/admin/components/BookingDetailsPanel';
import {
  parseManagementBooking,
  performBookingAction,
} from '../src/admin/services/admin.service';
import {
  activateAdminHotel,
  createAdminHotel,
  deactivateAdminHotel,
  getAdminHotels,
  getMyApprovedPartners,
  updateAdminHotel,
} from '../src/admin/services/hotel-admin.service';
import {
  activateRoomType,
  createRoomType,
  deactivateRoomType,
  getHotelRoomTypes,
  updateRoomType,
} from '../src/admin/services/room-type-admin.service';
import {
  changeAdminRoomStatus,
  createAdminRoom,
  deactivateAdminRoom,
  getAdminRoomTypes,
  updateAdminRoom,
} from '../src/admin/services/room-admin.service';

vi.mock('../src/services/realtime.service', () => ({
  disconnectRealtime: vi.fn(),
}));

type Role = 'ADMIN' | 'STAFF' | 'CUSTOMER';
interface Call {
  method: string;
  url: string;
  body: Record<string, unknown>;
}
let calls: Call[];
let rejectWrite: boolean;
const hotel = {
  id: 'hotel-a',
  name: 'Hotel A',
  slug: 'hotel-a',
  status: 'ACTIVE',
  starRating: 4,
  addressLine: '123 Đường A',
  description: 'Mẫu',
  province: { code: '79', name: 'TP HCM' },
  district: { code: '760', name: 'Quận 1' },
};
const roomType = {
  id: 'type-a',
  hotelId: hotel.id,
  name: 'Deluxe A',
  description: '',
  basePrice: '650000.00',
  maxAdults: 2,
  maxChildren: 0,
  bedType: 'DOUBLE',
  bedCount: 1,
  areaSqm: '25.00',
  isActive: true,
};
const oldType = {
  ...roomType,
  id: 'type-old',
  name: 'Hạng đã ngừng',
  isActive: false,
};
let room: {
  id: string;
  hotelId: string;
  roomTypeId: string;
  roomNumber: string;
  floor: number;
  status: string;
  isActive: boolean;
  roomType: { id: string; name: string };
};
const rawBooking = {
  id: 'booking-a',
  code: 'BK-A',
  status: 'CONFIRMED',
  guestName: 'Khách A',
  guestEmail: 'guest@test.local',
  hotel,
  checkIn: '2026-10-10',
  checkOut: '2026-10-12',
  totalAmount: '1300000.00',
  payments: [
    {
      id: 'payment-a',
      method: 'CASH',
      status: 'PENDING',
      amount: '1300000.00',
      currency: 'VND',
      createdAt: '2026-10-02',
    },
  ],
};
const typeValues = {
  name: 'Deluxe mới',
  description: '',
  basePrice: 650000,
  maxAdults: 2,
  maxChildren: 0,
  bedType: 'DOUBLE' as const,
  bedCount: 1,
};
const hotelValues = {
  partnerId: 'partner-a',
  provinceCode: '79',
  districtCode: '760',
  name: 'Khách sạn mới',
  description: '',
  starRating: 3,
  addressLine: '123 Đường A',
  checkInTime: '14:00',
  checkOutTime: '12:00',
  status: 'DRAFT' as const,
};

function signIn(role: Role = 'STAFF', id = 'actor-a') {
  useAuthStore.setState({
    user: { id, email: 'actor@test.local', fullName: 'Actor', role },
    accessToken: 'test-token',
    isAuthenticated: true,
    isLoading: false,
    error: null,
  });
}
function response(config: InternalAxiosRequestConfig, data: unknown) {
  return { config, data, status: 200, statusText: 'OK', headers: {} };
}
function list(data: unknown[]) {
  return {
    data,
    meta: { page: 1, limit: 10, total: data.length, totalPages: 1 },
  };
}
function writes() {
  return calls.filter((item) => item.method !== 'get');
}
function page(element: React.ReactNode) {
  return render(<MemoryRouter>{element}</MemoryRouter>);
}
async function selectHotel(label: string) {
  await screen.findByRole('option', { name: 'Hotel A' });
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: hotel.id },
    });
  });
}
async function submit(buttonName: string) {
  const button = screen.getByRole('button', { name: buttonName });
  await act(async () => fireEvent.submit(button.closest('form')!));
}

beforeEach(() => {
  calls = [];
  rejectWrite = false;
  localStorage.clear();
  signIn();
  room = {
    id: 'room-a',
    hotelId: hotel.id,
    roomTypeId: roomType.id,
    roomNumber: '101',
    floor: 1,
    status: 'AVAILABLE',
    isActive: true,
    roomType: { id: roomType.id, name: roomType.name },
  };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (!input.includes('/locations/'))
        throw new Error(`Unexpected fetch ${input}`);
      return {
        ok: true,
        status: 200,
        json: async () =>
          input.endsWith('/districts')
            ? [{ code: '760', name: 'Quận 1', provinceCode: '79' }]
            : [{ code: '79', name: 'TP HCM' }],
      };
    }),
  );
  http.defaults.adapter = async (config) => {
    const method = config.method ?? 'get';
    const url = config.url ?? '';
    const body =
      typeof config.data === 'string'
        ? (JSON.parse(config.data) as Record<string, unknown>)
        : (config.data ?? {});
    calls.push({ method, url, body });
    if (method !== 'get') {
      if (rejectWrite) {
        throw new AxiosError(
          'Booking hiệu lực',
          'ERR_BAD_REQUEST',
          config,
          undefined,
          {
            ...response(config, { message: 'Phòng có booking hiệu lực' }),
            status: 409,
          },
        );
      }
      if (url === '/rooms/room-a') {
        if (method === 'delete') room.isActive = false;
        else Object.assign(room, body);
      }
      if (url === '/rooms/room-a/status') Object.assign(room, body);
      return response(config, {});
    }
    if (url === '/hotels/management/all')
      return response(config, list([hotel]));
    if (url.startsWith('/room-types/management/hotel/')) {
      return response(config, { data: [roomType, oldType] });
    }
    if (url === '/rooms/hotel/hotel-a')
      return response(config, list([{ ...room }]));
    if (url === '/partners/me')
      return response(config, {
        data: [
          {
            id: 'partner-a',
            name: 'Partner A',
            status: 'APPROVED',
            membershipRole: 'STAFF',
          },
          { id: 'partner-pending', name: 'Partner chờ', status: 'PENDING' },
        ],
      });
    if (url === '/management/bookings')
      return response(config, list([rawBooking]));
    if (url === '/management/bookings/booking-a')
      return response(config, rawBooking);
    throw new Error(`Unexpected API: ${method} ${url}`);
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({
    user: null,
    accessToken: null,
    isAuthenticated: false,
  });
});

const mutations = [
  ['create hotel', () => createAdminHotel(hotelValues)],
  ['update hotel', () => updateAdminHotel(hotel.id, { name: 'Tên mới' })],
  ['deactivate hotel', () => deactivateAdminHotel(hotel.id)],
  ['activate hotel', () => activateAdminHotel(hotel.id)],
  ['create room type', () => createRoomType(hotel.id, typeValues)],
  [
    'update room type',
    () => updateRoomType(roomType.id, { basePrice: 700000 }),
  ],
  ['deactivate room type', () => deactivateRoomType(roomType.id)],
  ['activate room type', () => activateRoomType(roomType.id)],
  [
    'create room',
    () =>
      createAdminRoom({
        hotelId: hotel.id,
        roomTypeId: roomType.id,
        roomNumber: '102',
        floor: 1,
        status: 'AVAILABLE',
        isActive: true,
      }),
  ],
  ['update room', () => updateAdminRoom(room.id, { roomNumber: '105' })],
  ['deactivate room', () => deactivateAdminRoom(room.id)],
  ['activate room', () => updateAdminRoom(room.id, { isActive: true })],
  ['room status', () => changeAdminRoomStatus(room.id, 'CLEANING')],
  [
    'cash',
    () => performBookingAction(rawBooking.id, 'payment/cash/complete'),
  ],
  ['check-in', () => performBookingAction(rawBooking.id, 'check-in')],
  ['check-out', () => performBookingAction(rawBooking.id, 'check-out')],
] as const;

describe('Actual frontend services', () => {
  it('uses tenant management APIs and includes inactive inventory', async () => {
    const hotels = await getAdminHotels({ page: 1, limit: 10 });
    const fullTypes = await getHotelRoomTypes(hotel.id);
    const selectorTypes = await getAdminRoomTypes(hotel.id);
    expect(hotels.meta.total).toBe(1);
    expect(fullTypes.map((item) => item.isActive)).toEqual([true, false]);
    expect(selectorTypes.map((item) => item.id)).toEqual([
      'type-a',
      'type-old',
    ]);
    expect(calls.map((call) => call.url)).toEqual([
      '/hotels/management/all',
      '/room-types/management/hotel/hotel-a',
      '/room-types/management/hotel/hotel-a',
    ]);
  });
  it('uses approved partner memberships without OWNER/MANAGER filtering', async () => {
    expect(await getMyApprovedPartners()).toEqual([
      { id: 'partner-a', name: 'Partner A' },
    ]);
  });
  for (const role of ['ADMIN', 'CUSTOMER'] as const) {
    it.each(mutations)(
      `${role} cannot %s even by calling services directly`,
      async (_, action) => {
        signIn(role);
        await expect(action()).rejects.toThrow('Chỉ STAFF');
        expect(writes()).toEqual([]);
      },
    );
  }
  it('STAFF can use all inventory and booking write helpers', async () => {
    for (const [, action] of mutations) await action();
    expect(writes()).toHaveLength(mutations.length);
    expect(writes()[0].body).toEqual(hotelValues);
    expect(
      writes().some(
        (item) => item.url === '/management/bookings/booking-a/check-out',
      ),
    ).toBe(true);
  });
  it('rechecks the current role when an old callback is executed', async () => {
    const savedAction = () => updateAdminRoom(room.id, { floor: 2 });
    signIn('ADMIN');
    await expect(savedAction()).rejects.toThrow('Chỉ STAFF');
    expect(writes()).toEqual([]);
  });
  it('denies writes after logout and denies manual OCCUPIED', async () => {
    await expect(changeAdminRoomStatus(room.id, 'OCCUPIED')).rejects.toThrow(
      'OCCUPIED',
    );
    useAuthStore.setState({ accessToken: null, isAuthenticated: false });
    await expect(updateAdminRoom(room.id, { floor: 2 })).rejects.toThrow(
      'Chỉ STAFF',
    );
    expect(writes()).toEqual([]);
  });
});

describe('Actual management pages', () => {
  for (const role of ['ADMIN', 'STAFF'] as const) {
    it(`${role}: hotel write controls match role`, async () => {
      signIn(role);
      page(<HotelsPage />);
      await screen.findByRole('link', { name: 'Xem' });
      expect(Boolean(screen.queryByRole('button', { name: 'Sửa' }))).toBe(
        role === 'STAFF',
      );
      expect(
        Boolean(screen.queryByRole('button', { name: '+ Thêm khách sạn' })),
      ).toBe(role === 'STAFF');
      expect(writes()).toEqual([]);
    });
    it(`${role}: inactive room types remain manageable/readable`, async () => {
      signIn(role);
      page(<RoomTypesPage />);
      await selectHotel('Khách sạn');
      await screen.findByText('Hạng đã ngừng');
      expect(
        Boolean(screen.queryByRole('button', { name: '+ Thêm hạng phòng' })),
      ).toBe(role === 'STAFF');
      expect(screen.queryAllByRole('button', { name: 'Sửa' }).length).toBe(
        role === 'STAFF' ? 2 : 0,
      );
    });
    it(`${role}: physical room profile and status controls match role`, async () => {
      signIn(role);
      page(<RoomsPage />);
      await selectHotel('Khách sạn cần quản lý');
      await screen.findByText('101');
      expect(
        Boolean(screen.queryByRole('button', { name: '+ Thêm phòng' })),
      ).toBe(role === 'STAFF');
      expect(Boolean(screen.queryByRole('button', { name: 'Sửa' }))).toBe(
        role === 'STAFF',
      );
      expect(
        Boolean(screen.queryByLabelText('Thay đổi trạng thái phòng 101')),
      ).toBe(role === 'STAFF');
    });
    it(`${role}: payment cash action matches role`, async () => {
      signIn(role);
      page(<PaymentsPage />);
      await screen.findByText('BK-A');
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Chi tiết' })),
      );
      await waitFor(() =>
        expect(calls.some((call) => call.url.endsWith('/booking-a'))).toBe(
          true,
        ),
      );
      expect(
        Boolean(
          screen.queryByRole('button', { name: 'Xác nhận đã thu tiền mặt' }),
        ),
      ).toBe(role === 'STAFF');
    });
  }
  it('STAFF creates a DRAFT hotel for its approved partner', async () => {
    page(<HotelsPage />);
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm khách sạn' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Partner A' });
    expect(
      within(dialog).queryByRole('option', { name: 'Partner chờ' }),
    ).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Tên khách sạn'), {
      target: { value: 'Hotel mới' },
    });
    fireEvent.change(within(dialog).getByLabelText('Địa chỉ'), {
      target: { value: '123 Đường Mới' },
    });
    await act(async () =>
      fireEvent.change(within(dialog).getByLabelText('Tỉnh/thành phố'), {
        target: { value: '79' },
      }),
    );
    await within(dialog).findByRole('option', { name: 'Quận 1' });
    fireEvent.change(within(dialog).getByLabelText('Quận/huyện'), {
      target: { value: '760' },
    });
    await submit('Tạo khách sạn');
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: 'post',
      url: '/hotels',
      body: {
        partnerId: 'partner-a',
        provinceCode: '79',
        districtCode: '760',
        name: 'Hotel mới',
        status: 'DRAFT',
        checkInTime: '14:00',
        checkOutTime: '12:00',
      },
    });
  });
  it('STAFF edits a physical room and only sends changed profile fields', async () => {
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    fireEvent.change(screen.getByLabelText('Số phòng'), {
      target: { value: '105' },
    });
    await submit('Lưu thay đổi');
    expect(writes()).toEqual([
      { method: 'patch', url: '/rooms/room-a', body: { roomNumber: '105' } },
    ]);
    await screen.findByText('105');
  });
  it('STAFF deactivates, reactivates and changes room status', async () => {
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Ngừng hoạt động' }),
      ),
    );
    await screen.findByRole('button', { name: 'Kích hoạt' });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Kích hoạt' })),
    );
    const status = await screen.findByLabelText(
      'Thay đổi trạng thái phòng 101',
    );
    await act(async () =>
      fireEvent.change(status, { target: { value: 'CLEANING' } }),
    );
    expect(writes()).toEqual([
      { method: 'delete', url: '/rooms/room-a', body: {} },
      { method: 'patch', url: '/rooms/room-a', body: { isActive: true } },
      {
        method: 'patch',
        url: '/rooms/room-a/status',
        body: { status: 'CLEANING' },
      },
    ]);
  });
  it('shows backend booking conflicts without pretending a room was deactivated', async () => {
    rejectWrite = true;
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Ngừng hoạt động' }),
      ),
    );
    await screen.findByText('Phòng có booking hiệu lực');
    expect(room.isActive).toBe(true);
    expect(screen.queryByRole('button', { name: 'Kích hoạt' })).toBeNull();
  });
  it('does not offer manual occupancy or deactivation for an occupied room', async () => {
    room.status = 'OCCUPIED';
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    expect(
      screen.queryByLabelText('Thay đổi trạng thái phòng 101'),
    ).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Ngừng hoạt động',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
  it('STAFF creates a room type with hotel-scoped input', async () => {
    page(<RoomTypesPage />);
    await selectHotel('Khách sạn');
    await screen.findByText('Deluxe A');
    fireEvent.click(
      screen.getByRole('button', { name: '+ Thêm hạng phòng' }),
    );
    fireEvent.change(screen.getByLabelText('Tên hạng phòng'), {
      target: { value: 'Deluxe mới' },
    });
    fireEvent.change(screen.getByLabelText('Giá cơ bản / đêm (VNĐ)'), {
      target: { value: '700000' },
    });
    await submit('Tạo hạng phòng');
    expect(writes()[0]).toMatchObject({
      method: 'post',
      url: '/room-types',
      body: {
        hotelId: 'hotel-a',
        name: 'Deluxe mới',
        basePrice: 700000,
        isActive: true,
      },
    });
  });
  it('STAFF creates a physical room with the selected hotel and room type', async () => {
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm phòng' }));
    fireEvent.change(screen.getByLabelText('Số phòng'), {
      target: { value: '103' },
    });
    fireEvent.change(screen.getByLabelText('Hạng phòng'), {
      target: { value: 'type-a' },
    });
    fireEvent.change(screen.getByLabelText('Tầng'), {
      target: { value: '-1' },
    });
    await submit('Tạo phòng');
    expect(writes()[0]).toEqual({
      method: 'post',
      url: '/rooms',
      body: {
        hotelId: 'hotel-a',
        roomTypeId: 'type-a',
        roomNumber: '103',
        floor: -1,
        status: 'AVAILABLE',
        isActive: true,
      },
    });
  });
  it('an already-open room edit form disappears when role becomes ADMIN', async () => {
    page(<RoomsPage />);
    await selectHotel('Khách sạn cần quản lý');
    await screen.findByText('101');
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeTruthy();
    act(() => signIn('ADMIN'));
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).toBeNull();
    expect(writes()).toEqual([]);
  });
  it('booking detail actions are STAFF-only and unavailable while detail has an error', () => {
    const props = {
      booking: parseManagementBooking(rawBooking),
      loading: false,
      error: '',
      working: false,
      onClose: vi.fn(),
      onRetry: vi.fn(),
      onAction: vi.fn(),
    };
    const view = page(<BookingDetailsPanel {...props} />);
    expect(
      screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }),
    ).toBeTruthy();
    act(() => signIn('ADMIN'));
    expect(
      screen.queryByRole('button', { name: 'Xác nhận thu tiền mặt' }),
    ).toBeNull();
    act(() => signIn('STAFF'));
    view.rerender(
      <MemoryRouter>
        <BookingDetailsPanel {...props} error="Lỗi tải" />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole('button', { name: 'Xác nhận thu tiền mặt' }),
    ).toBeNull();
  });
});

describe('Actual route guard', () => {
  for (const role of ['STAFF', 'ADMIN', 'CUSTOMER'] as const) {
    it(`${role}: inventory management guard`, () => {
      signIn(role);
      render(
        <MemoryRouter initialEntries={['/admin/rooms']}>
          <Routes>
            <Route
              path="/admin/rooms"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'STAFF']}>
                  <p>Inventory</p>
                </ProtectedRoute>
              }
            />
            <Route path="/" element={<p>Public home</p>} />
            <Route path="/login" element={<p>Login</p>} />
          </Routes>
        </MemoryRouter>,
      );
      expect(Boolean(screen.queryByText('Inventory'))).toBe(
        role !== 'CUSTOMER',
      );
    });
  }
});
