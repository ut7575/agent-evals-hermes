import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

export function formatZodIssues(issues: { path: PropertyKey[]; message: string }[]): string[] {
  return issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
}

/** Validates a request body against a zod schema and returns the parsed (defaulted) value. */
export class ZodBody<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({ message: 'Validation failed', errors: formatZodIssues(result.error.issues) });
    }
    return result.data;
  }
}
