import { ServiceUnavailableException } from '@nestjs/common';

export async function residenceRequest<T>(path: string, body: unknown): Promise<T> {
  try {
    const response = await fetch(new URL('/api/internal/residence/' + path,
      process.env.RESIDENCE_SERVICE_URL ?? 'http://127.0.0.1:7102'), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {'content-type':'application/json','x-internal-token': process.env.INTERNAL_SERVICE_TOKEN ?? ''},
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Residence request failed');
    return await response.json() as T;
  } catch {
    throw new ServiceUnavailableException('Dịch vụ cư trú chưa sẵn sàng. Hãy thử lại.');
  }
}
