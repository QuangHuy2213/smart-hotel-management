
const API_URL = (
  import.meta.env.VITE_API_URL ??
  'http://localhost:3000/api'
).replace(/\/+$/, '');

export interface Province {
  code: string;
  name: string;
}

export interface District {
  code: string;
  name: string;
  provinceCode?: string;
}

function normalizeLocations(
  response: unknown,
): Province[] {
  let items: unknown = response;

  if (
    items !== null &&
    typeof items === 'object' &&
    !Array.isArray(items) &&
    'data' in items
  ) {
    items = items.data;
  }

  if (!Array.isArray(items)) {
    throw new Error(
      'Dữ liệu địa phương không đúng định dạng.',
    );
  }

  return items.map((item: unknown) => {
    if (
      item === null ||
      typeof item !== 'object' ||
      !('code' in item) ||
      !('name' in item)
    ) {
      throw new Error(
        'Thông tin địa phương không hợp lệ.',
      );
    }

    const code = item.code;
    const name = item.name;

    if (
      (typeof code !== 'string' &&
        typeof code !== 'number') ||
      typeof name !== 'string'
    ) {
      throw new Error(
        'Mã hoặc tên địa phương không hợp lệ.',
      );
    }

    return {
      code: String(code),
      name,
    };
  });
}

async function getLocations(
  path: string,
  signal?: AbortSignal,
): Promise<Province[]> {
  const response = await fetch(
    `${API_URL}${path}`,
    {
      signal,
      headers: {
        Accept: 'application/json',
      },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Không thể tải địa phương (${response.status}).`,
    );
  }

  const result: unknown =
    await response.json();

  return normalizeLocations(result);
}

export function getProvinces(
  signal?: AbortSignal,
): Promise<Province[]> {
  return getLocations(
    '/locations/provinces',
    signal,
  );
}

export function getDistricts(
  provinceCode: string,
  signal?: AbortSignal,
): Promise<District[]> {
  return getLocations(
    `/locations/provinces/${encodeURIComponent(
      provinceCode,
    )}/districts`,
    signal,
  );
}
