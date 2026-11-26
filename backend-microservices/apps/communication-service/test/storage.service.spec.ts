import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { StorageService, type StorageUploadFile, STORAGE_MAX_FILE_BYTES, STORAGE_MAX_AVATAR_BYTES } from '../src/storage.service';

const userId = '22222222-2222-4222-8222-222222222222';
const savedEnvironment = { ...process.env };
const file = (overrides: Partial<StorageUploadFile> = {}): StorageUploadFile => ({
  originalname: 'Ảnh hiện trường.PNG', mimetype: 'image/png', size: 5,
  buffer: Buffer.from('image'), ...overrides,
});
const json = (value: object, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json' },
});
let fetchMock: jest.SpiedFunction<typeof fetch>;
let warningMock: jest.SpiedFunction<Logger['warn']>;

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://storage.test';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_storage_test';
  process.env.SUPABASE_STORAGE_BUCKET = 'homie-files';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  fetchMock = jest.spyOn(globalThis, 'fetch');
  warningMock = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...savedEnvironment };
  jest.restoreAllMocks();
});

describe('Storage Service upload ownership and provider contract', () => {
  it('recovers from a temporary connection reset while checking the bucket', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ signedURL: '/object/sign/homie-files/test?token=test' }));
    await expect(new StorageService().upload(file(), userId, 'maintenance')).resolves.toMatchObject({
      fileName: 'Ảnh hiện trường.PNG', size: 5,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0][0]).toBe(fetchMock.mock.calls[1][0]);
  });

  it('retries an upload only when DNS failed before sending the request', async () => {
    fetchMock.mockResolvedValueOnce(json({}))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'EAI_AGAIN' } }))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ signedURL: '/object/sign/homie-files/test?token=test' }));
    await expect(new StorageService().upload(file(), userId, 'maintenance')).resolves.toMatchObject({size: 5});
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[2][0]);
    expect(Buffer.from(fetchMock.mock.calls[1][1]!.body as Uint8Array))
      .toEqual(Buffer.from(fetchMock.mock.calls[2][1]!.body as Uint8Array));
  });

  it('recovers when the bucket response disconnects while its body is being read', async () => {
    const brokenBody = new ReadableStream({ start(controller) {
      controller.error(new TypeError('response interrupted', {cause: {code: 'ECONNRESET'}}));
    } });
    fetchMock.mockResolvedValueOnce(new Response(brokenBody))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({signedURL: '/object/sign/homie-files/test?token=test'}));
    await expect(new StorageService().upload(file(), userId, 'maintenance')).resolves.toMatchObject({size: 5});
    expect(fetchMock.mock.calls[0][0]).toBe(fetchMock.mock.calls[1][0]);
  });

  it('does not send the file again after a socket reset with an unknown upload outcome', async () => {
    fetchMock.mockResolvedValueOnce(json({}))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } }));
    await expect(new StorageService().upload(file(), userId, 'maintenance'))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('recovers a timed-out signed URL request without uploading a second object', async () => {
    fetchMock.mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockRejectedValueOnce(new DOMException('Provider timeout', 'TimeoutError'))
      .mockResolvedValueOnce(json({ signedURL: '/object/sign/homie-files/test?token=test' }));
    await expect(new StorageService().upload(file(), userId, 'maintenance')).resolves.toMatchObject({size: 5});
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[2][0]).toBe(fetchMock.mock.calls[3][0]);
  });

  it('does not retry certificate errors or expose provider error details in logs', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Private provider detail sb_secret_storage_test', {
      cause: { code: 'CERT_HAS_EXPIRED' },
    }));
    await expect(new StorageService().upload(file(), userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warningMock.mock.calls.flat().join(' ')).not.toContain('sb_secret_storage_test');
  });

  it('uploads into the authenticated owner path and preserves private signed URL response', async () => {
    fetchMock.mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ signedURL: '/object/sign/homie-files/receipt?token=signed-test' }));
    const result = await new StorageService().upload(file(), userId, '../../Payment Proof');
    expect(result).toMatchObject({
      fileName: 'Ảnh hiện trường.PNG', mimeType: 'image/png', size: 5,
      url: 'https://storage.test/storage/v1/object/sign/homie-files/receipt?token=signed-test',
    });
    expect(result.path).toMatch(new RegExp(`^------payment-proof/${userId}/[0-9]+-[0-9a-f-]+\\.png$`));
    const [uploadUrl, uploadInit] = fetchMock.mock.calls[1];
    expect(uploadUrl).toBe(`https://storage.test/storage/v1/object/homie-files/${result.path}`);
    expect(new Headers(uploadInit?.headers).get('apikey')).toBe('sb_secret_storage_test');
    expect(new Headers(uploadInit?.headers).has('authorization')).toBe(false);
    expect(new Headers(uploadInit?.headers).get('x-upsert')).toBe('false');
    expect(Buffer.from(uploadInit!.body as Uint8Array)).toEqual(Buffer.from('image'));
    expect(uploadInit?.redirect).toBe('error');
    expect(uploadInit?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual({ expiresIn: 365 * 24 * 60 * 60 });
  });

  it.each([
    ['missing', undefined, undefined],
    ['unsupported MIME', file({ mimetype: 'text/html' }), undefined],
    ['oversize', file({ size: STORAGE_MAX_FILE_BYTES + 1 }), undefined],
    ['PDF avatar', file({ mimetype: 'application/pdf' }), 'avatar'],
    ['oversize avatar', file({ size: STORAGE_MAX_AVATAR_BYTES + 1 }), 'avatar'],
    ['non-string category', file(), ['avatar'] as unknown as string],
  ])('rejects %s before provider access', async (_name, input, category) => {
    await expect(new StorageService().upload(input, userId, category)).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses caller path traversal in the owner argument', async () => {
    await expect(new StorageService().upload(file(), '../other-user', 'general')).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails before storage calls if the provider is not configured', async () => {
    delete process.env.SUPABASE_SECRET_KEY;
    await expect(new StorageService().upload(file(), userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([404, 400])('creates a private bucket only after provider missing-bucket HTTP %s', async (status) => {
    fetchMock.mockResolvedValueOnce(json({ code: 'NoSuchBucket' }, status))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ signedUrl: 'https://signed.storage.test/file?token=test' }));
    const result = await new StorageService().upload(file({ originalname: 'avatar' }), userId, 'avatar');
    expect(result.path.startsWith(`avatars/${userId}/`)).toBe(true);
    expect(result.path.endsWith('.png')).toBe(true);
    expect(result.url).toBe('https://signed.storage.test/file?token=test');
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toMatchObject({
      id: 'homie-files', public: false, file_size_limit: STORAGE_MAX_FILE_BYTES,
    });
  });

  it('accepts the private bucket creation race and legacy service-role credentials', async () => {
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    fetchMock.mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({}, 409))
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({ signedURL: '/storage/v1/object/sign/file?token=test' }));
    await expect(new StorageService().upload(file(), userId)).resolves.toMatchObject({
      url: 'https://storage.test/storage/v1/object/sign/file?token=test',
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer service-role-test');
  });

  it.each([401, 500, 400])('does not create a bucket after unrelated provider HTTP %s', async status => {
    fetchMock.mockResolvedValueOnce(json({ code: 'Unexpected' }, status));
    await expect(new StorageService().upload(file(), userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports failed uploads without attempting signing', async () => {
    fetchMock.mockResolvedValueOnce(json({})).mockResolvedValueOnce(json({}, 503));
    await expect(new StorageService().upload(file(), userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([json({}, 503), json({})])('reports a signing failure after a successful upload', async response => {
    fetchMock.mockResolvedValueOnce(json({})).mockResolvedValueOnce(json({})).mockResolvedValueOnce(response);
    await expect(new StorageService().upload(file(), userId)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('maps provider connection loss to unavailable without exposing credential-bearing details', async () => {
    fetchMock.mockRejectedValueOnce(new Error('provider details and secret'));
    await expect(new StorageService().upload(file(), userId)).rejects.toThrow('Kết nối kho lưu trữ đang gián đoạn. Vui lòng thử lại.');
  });
});
