import type { NextFunction, Request, Response } from 'express';
import type { Shift } from '@prisma/client';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { bangkokDateString, shiftDateValue } from '../lib/time';

declare module 'express-serve-static-core' {
  interface Request {
    headShift?: Shift;
  }
}

/**
 * Dynamic HeadShift check. HEADSHIFT is NOT a role (not in users, not in the JWT):
 * the actor must have a `shifts` row with is_head_shift = true for today's Asia/Bangkok date.
 * Must run after verifyToken.
 */
export async function verifyHeadShift(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  const shift = await prisma.shift.findFirst({
    where: {
      staffId: req.user.id,
      shiftDate: shiftDateValue(bangkokDateString()),
      isHeadShift: true,
    },
  });
  if (!shift) throw new HttpError(403, "Only today's HeadShift can do this");
  req.headShift = shift;
  next();
}
