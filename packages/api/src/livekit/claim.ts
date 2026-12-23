import { timingSafeEqual } from 'node:crypto';

export const WORKER_SECRET_HEADER = 'x-livekit-worker-secret';

export function isWorkerSecretValid(
  supplied: string | string[] | undefined,
  expected: string,
): boolean {
  if (typeof supplied !== 'string') return false;
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
