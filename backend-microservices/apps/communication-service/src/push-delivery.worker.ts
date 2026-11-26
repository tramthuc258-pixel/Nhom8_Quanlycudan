import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { FirebasePush } from './firebase-push';
import { PushDeliveryRepository } from './push-delivery.repository';
import type { PushJob } from './push-delivery.repository';
import { PushDeviceDirectory } from './push-device-directory';

@Injectable()
export class PushDeliveryWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(PushDeliveryWorker.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly queue: PushDeliveryRepository,
    private readonly devices: PushDeviceDirectory,
    private readonly firebase: FirebasePush,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.PUSH_DELIVERY_ENABLED === 'false') return;
    if (!this.firebase.configured) return;
    const tick = () => {
      this.current ??= this.flush()
        .catch(() => {
          this.logger.warn('Tạm thời không đọc được hàng đợi gửi push.');
        })
        .finally(() => {
          this.current = undefined;
        });
    };
    this.timer = setInterval(tick, 1000);
    this.timer.unref();
    tick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    await this.current;
  }

  private async flush(): Promise<void> {
    await this.queue.expire();
    for (let index = 0; index < 20 && !this.stopping; index++) {
      const job = await this.queue.claim();
      if (!job) return;
      await this.deliver(job);
    }
  }

  private async deliver(job: PushJob): Promise<void> {
    let retry = false;
    try {
      const handled = new Set(job.handledDeviceIds);
      for (const device of await this.devices.findActive(job.userId)) {
        if (handled.has(device.id)) continue;
        if (!(await this.queue.checkpoint(job))) return;
        try {
          if ((await this.firebase.send(job, device)) === 'invalid-token') {
            await this.devices.invalidate(job.userId, device);
          }
        } catch {
          retry = true;
          continue;
        }
        if (!(await this.queue.checkpoint(job, device.id))) return;
      }
    } catch {
      retry = true;
    }
    if (retry) {
      this.logger.warn(
        `Push ${job.id} sẽ thử lại sau lần gửi ${job.attempts}.`,
      );
    }
    await this.queue.finish(job, retry);
  }
}
