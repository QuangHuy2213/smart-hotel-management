import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

export async function runSyntheticV3() {
  const secret = process.env.ML_SERVICE_SECRET ?? '';
  const url = process.env.ML_SERVICE_URL?.trim() ?? '';
  if (!URL.canParse(url) || secret.length < 32) {
    throw new ServiceUnavailableException('Kiểm tra ML_SERVICE_URL và ML_SERVICE_SECRET trên backend.');
  }
  const base = new URL(url);
  const local = process.env.NODE_ENV !== 'production' && base.protocol === 'http:' &&
    ['localhost','127.0.0.1'].includes(base.hostname);
  if ((!local && base.protocol !== 'https:') || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new ServiceUnavailableException('Địa chỉ dịch vụ ML không hợp lệ.');
  }
  try {
    const res = await fetch(new URL('/demo-v3',base), {
      method:'POST', redirect:'error', headers:{Authorization:'Bearer '+secret},
      signal:AbortSignal.timeout(125000),
    });
    if (res.status === 409) throw new ConflictException('Đang có lượt mô phỏng khác. Vui lòng thử lại sau.');
    if (res.status === 404) throw new ServiceUnavailableException('Dịch vụ Python chưa có /demo-v3. Hãy cập nhật hotel-ml.');
    if (res.status === 403) throw new ServiceUnavailableException('Kiểm tra khóa kết nối giữa backend và ML.');
    if (!res.ok) throw new Error('ML unavailable');
    const r = await res.json() as Record<string,unknown>;
    if (r.source !== 'synthetic' || r.schemaVersion !== 3 || r.status !== 'ok' ||
        !Array.isArray(r.profiles) || r.profiles.length !== 60 || !r.metrics) throw new Error('Bad demo');
    return r;
  } catch (error) {
    if (error instanceof ConflictException || error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException('Không chạy được mô phỏng. Kiểm tra dịch vụ ML và thử lại.');
  }
}
