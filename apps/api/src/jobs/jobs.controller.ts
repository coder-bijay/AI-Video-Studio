import { ConflictException, Controller, Get, NotFoundException, Param, Post, Sse, type MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { CurrentUser, Db, type AuthUser } from '../common/common';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

@Controller('jobs')
export class JobsController {
  constructor(private readonly db: Db) {}

  @Get()
  recent(@CurrentUser() u: AuthUser) {
    return this.db.client.generationJob.findMany({ where: { ownerId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  @Get(':id')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const j = await this.db.client.generationJob.findFirst({ where: { id, ownerId: u.id } });
    if (!j) throw new NotFoundException('Job not found');
    return j;
  }

  @Post(':id/cancel')
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const j = await this.get(u, id);
    if (TERMINAL.has(j.status)) throw new ConflictException(`Job is already ${j.status}`);
    // Workers check this flag between steps and stop cooperatively.
    return this.db.client.generationJob.update({ where: { id }, data: { status: 'CANCELLED' } });
  }

  /** Server-sent progress events; closes once the job reaches a terminal state. */
  @Sse(':id/events')
  events(@CurrentUser() u: AuthUser, @Param('id') id: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((sub) => {
      let last = '';
      const tick = async () => {
        const j = await this.db.client.generationJob.findFirst({ where: { id, ownerId: u.id } });
        if (!j) {
          sub.error(new NotFoundException('Job not found'));
          return;
        }
        const data = { id: j.id, status: j.status, progress: j.progress, message: j.message, error: j.error };
        const s = JSON.stringify(data);
        if (s !== last) {
          last = s;
          sub.next({ data });
        }
        if (TERMINAL.has(j.status)) {
          clearInterval(timer);
          sub.complete();
        }
      };
      const timer = setInterval(() => void tick().catch((e) => sub.error(e)), 1000);
      void tick();
      return () => clearInterval(timer);
    });
  }
}
