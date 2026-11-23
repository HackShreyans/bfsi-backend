import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs/operators';

/**
 * Removes credential fields from every API response.
 *
 * Many services return Prisma User rows directly or through relations
 * (manager.user, agent.user, ...). Those rows contain the bcrypt `password`
 * hash and the live `refreshToken`, which would let any reader impersonate
 * that user. A user record is recognised by having an `email` key, so the
 * top-level `{ accessToken, refreshToken, user }` login response is untouched.
 */
const SECRET_KEYS = ['password', 'refreshToken', 'plainPassword'];

function strip(value: unknown, seen: WeakSet<object>): unknown {
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (seen.has(value as object)) return value;
  seen.add(value as object);
  if (Array.isArray(value)) {
    value.forEach((item) => strip(item, seen));
    return value;
  }
  const record = value as Record<string, unknown>;
  if ('email' in record) {
    for (const key of SECRET_KEYS) delete record[key];
  }
  for (const key of Object.keys(record)) strip(record[key], seen);
  return value;
}

@Injectable()
export class StripSecretsInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((data) => strip(data, new WeakSet())));
  }
}
