export type JsonRecord = Record<string, any>;

export async function apiRequest<T = any>(
  url: string,
  options?: { method?: 'GET' | 'POST'; body?: JsonRecord; token?: string; headers?: Record<string, string> }
): Promise<T> {
  const method = options?.method ?? (options?.body ? 'POST' : 'GET');
  const headers: Record<string, string> = { ...(options?.headers ?? {}) };
  if (options?.body) headers['content-type'] = 'application/json';
  if (options?.token) headers['x-admin-token'] = options.token;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: options?.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error('Không thể kết nối máy chủ Trạm 09 — dữ liệu chưa được đồng bộ.');
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const error = new Error(data?.message || data?.error || `Lỗi máy chủ (mã ${res.status}).`);
    (error as any).status = res.status;
    throw error;
  }
  return data as T;
}
