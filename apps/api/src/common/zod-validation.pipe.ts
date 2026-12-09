import { HttpStatus, type PipeTransform } from '@nestjs/common';
import { readableIssues, type z } from '@uvs/validation';
import { AppError } from './errors.js';

/** Validates and parses a request part with a Zod schema: `@Body(new ZodPipe(schema))`. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      // The message says what is wrong in plain words; `details` keeps the field paths for forms.
      const details = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        readableIssues(details),
        details,
      );
    }
    return r.data;
  }
}
