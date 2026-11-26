import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export const STORAGE_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const STORAGE_MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const allowedMimeTypes = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
]);
const connectErrors = new Set([
  'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ENETUNREACH',
  'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
]);
const transientReadErrors = new Set([
  ...connectErrors, 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'TIMEOUT',
]);

function networkCodes(error: unknown, depth = 0): string[] {
  if (!error || typeof error !== 'object' || depth > 3) return [];
  const value = error as Record<string, unknown>;
  return [
    ...(typeof value.code === 'string' ? [value.code] : []),
    ...(value.name === 'TimeoutError' ? ['TIMEOUT'] : []),
    ...networkCodes(value.cause, depth + 1),
    ...(Array.isArray(value.errors) ? value.errors.flatMap(item => networkCodes(item, depth + 1)) : []),
  ];
}

export interface StorageUploadFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}
export interface StorageUploadResult {
  path: string;
  url: string;
  fileName: string;
  mimeType: string;
  size: number;
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly baseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '');
  private readonly serviceKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  private readonly bucket = process.env.SUPABASE_STORAGE_BUCKET ?? 'homie-files';

  assertConfigured(): void {
    if (!this.baseUrl || !this.serviceKey) {
      throw new ServiceUnavailableException('Supabase Storage chưa được cấu hình trên máy chủ.');
    }
  }

  async upload(file: StorageUploadFile | undefined, userId: string, category?: string): Promise<StorageUploadResult> {
    if (!file) throw new BadRequestException('Hãy chọn tệp cần tải lên.');
    if (!allowedMimeTypes.has(file.mimetype)) {
      throw new BadRequestException('Chỉ chấp nhận JPG, PNG, WebP hoặc PDF.');
    }
    if (file.size > STORAGE_MAX_FILE_BYTES || file.buffer.byteLength > STORAGE_MAX_FILE_BYTES) {
      throw new BadRequestException('Tệp không được vượt quá 10 MB.');
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      throw new BadRequestException('Chủ sở hữu tệp không hợp lệ.');
    }
    if (category !== undefined && typeof category !== 'string') {
      throw new BadRequestException('Nhóm tệp không hợp lệ.');
    }
    const normalizedCategory = (category ?? 'general').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40) || 'general';
    const isAvatar = normalizedCategory === 'avatar';
    if (isAvatar && !file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Ảnh đại diện chỉ chấp nhận JPG, PNG hoặc WebP.');
    }
    if (isAvatar && (file.size > STORAGE_MAX_AVATAR_BYTES || file.buffer.byteLength > STORAGE_MAX_AVATAR_BYTES)) {
      throw new BadRequestException('Ảnh đại diện không được vượt quá 2 MB.');
    }
    this.assertConfigured();

    // The 10 MB upload limit must also work over slower external connections.
    const operationSignal = AbortSignal.timeout(120000);
    await this.ensureBucket(operationSignal);
    const folder = isAvatar ? 'avatars' : normalizedCategory;
    const objectPath = `${folder}/${userId}/${Date.now()}-${randomUUID()}${this.extension(file.originalname, file.mimetype)}`;
    const response = await this.storageFetch(`/object/${encodeURIComponent(this.bucket)}/${objectPath}`, operationSignal, {
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': file.mimetype, 'x-upsert': 'false' },
      body: new Uint8Array(file.buffer),
    });
    if (!response.ok) {
      throw new ServiceUnavailableException(`Không thể tải tệp lên Supabase Storage (${response.status}).`);
    }
    return {
      path: objectPath,
      url: await this.createSignedUrl(objectPath, operationSignal),
      fileName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
    };
  }

  private async storageFetch(path: string, operationSignal: AbortSignal, init: RequestInit = {}): Promise<Response> {
    const method = init.method ?? 'GET';
    const repeatable = method === 'GET' || path.startsWith('/object/sign/');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(`${this.baseUrl}/storage/v1${path}`, {
          ...init, redirect: 'error',
          signal: AbortSignal.any([operationSignal, AbortSignal.timeout(repeatable ? 15000 : 90000)]),
        });
        // Provider responses are small JSON documents. Consume them within the
        // attempt so interrupted reads are handled and pooled sockets are freed.
        const body = await response.arrayBuffer();
        return new Response([204, 205, 304].includes(response.status) ? null : body, {
          status: response.status, statusText: response.statusText, headers: response.headers,
        });
      } catch (error) {
        const codes = networkCodes(error);
        const retryable = codes.length > 0 && codes.every(code =>
          (repeatable ? transientReadErrors : connectErrors).has(code));
        // A socket reset after sending an upload may mean the object already exists.
        // Only retry writes when the connection failed before a request was sent.
        const retry = attempt === 0 && !operationSignal.aborted && retryable;
        const safeCode = (codes[0] ?? 'NETWORK_ERROR').replace(/[^A-Z0-9_]/g, '').slice(0, 60);
        this.logger.warn(`Storage ${method} failed: ${safeCode}; attempt=${attempt + 1}; retry=${retry}`);
        if (retry) {
          await new Promise(resolve => setTimeout(resolve, 250));
          continue;
        }
        throw new ServiceUnavailableException(operationSignal.aborted || codes.includes('TIMEOUT')
          ? 'Tải tệp quá thời gian chờ. Vui lòng thử lại.'
          : 'Kết nối kho lưu trữ đang gián đoạn. Vui lòng thử lại.');
      }
    }
    throw new ServiceUnavailableException('Không thể kết nối kho lưu trữ.');
  }

  private async ensureBucket(operationSignal: AbortSignal): Promise<void> {
    const headers = { ...this.authHeaders(), 'content-type': 'application/json' };
    const existing = await this.storageFetch(`/bucket/${encodeURIComponent(this.bucket)}`, operationSignal, { headers });
    if (existing.ok) return;
    if (!(await this.isMissingBucketResponse(existing))) {
      throw new ServiceUnavailableException('Không thể kiểm tra Supabase Storage bucket.');
    }
    const created = await this.storageFetch('/bucket', operationSignal, {
      method: 'POST', headers,
      body: JSON.stringify({
        id: this.bucket, name: this.bucket, public: false,
        file_size_limit: STORAGE_MAX_FILE_BYTES, allowed_mime_types: [...allowedMimeTypes],
      }),
    });
    if (!created.ok && created.status !== 409) {
      throw new ServiceUnavailableException('Không thể tạo Supabase Storage bucket.');
    }
  }

  private async isMissingBucketResponse(response: Response): Promise<boolean> {
    if (response.status === 404) return true;
    if (response.status !== 400) return false;
    const payload = await response.json().catch(() => null) as { statusCode?: string | number; code?: string; error?: string } | null;
    return payload?.code === 'NoSuchBucket' || String(payload?.statusCode) === '404' || payload?.error === 'Bucket not found';
  }

  private async createSignedUrl(objectPath: string, operationSignal: AbortSignal): Promise<string> {
    const response = await this.storageFetch(`/object/sign/${encodeURIComponent(this.bucket)}/${objectPath}`, operationSignal, {
      method: 'POST',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ expiresIn: 365 * 24 * 60 * 60 }),
    });
    if (!response.ok) {
      throw new ServiceUnavailableException('Tệp đã tải lên nhưng không thể tạo đường dẫn truy cập bảo mật.');
    }
    const result = await response.json().catch(() => null) as { signedURL?: string; signedUrl?: string } | null;
    const signed = result?.signedUrl ?? result?.signedURL;
    if (typeof signed !== 'string' || !signed) {
      throw new ServiceUnavailableException('Supabase không trả về đường dẫn tệp đã ký.');
    }
    if (signed.startsWith('http://') || signed.startsWith('https://')) return signed;
    const normalized = signed.startsWith('/') ? signed : `/${signed}`;
    return normalized.startsWith('/storage/v1/') ? `${this.baseUrl}${normalized}` : `${this.baseUrl}/storage/v1${normalized}`;
  }

  private authHeaders(): Record<string, string> {
    const key = this.serviceKey!;
    return { apikey: key, ...(key.startsWith('sb_secret_') ? {} : { authorization: `Bearer ${key}` }) };
  }

  private extension(name: string, mimeType: string): string {
    const match = name.toLowerCase().match(/\.[a-z0-9]{1,8}$/);
    if (match) return match[0];
    return ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' } as Record<string, string>)[mimeType] ?? '';
  }
}
