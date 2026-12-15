import { Router } from 'express';
import type { Prisma, Shift, AttendanceLog, User } from '@prisma/client';
import { z } from 'zod';
import { toCsv } from '../lib/csv';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { addDays, bangkokDateString, bangkokInstant, shiftDateValue, weekStart } from '../lib/time';
import { requireRole, verifyToken } from '../middleware/auth';
import { verifyHeadShift } from '../middleware/verifyHeadShift';
import { clockInRequestFlex, pushFlex } from '../services/line';

export const shiftsRouter = Router();
shiftsRouter.use(verifyToken);

const MANAGERS = ['MANAGER', 'OWNER'] as const;
const LATE_GRACE_MS = 10 * 60 * 1000;

// ---------- formatting helpers ----------------------------------------------------------

const hhmmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
const hhmm = (d: Date) => hhmmFmt.format(d).replace('24:', '00:');

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const duty = z.enum(['LINE_COOK', 'CASHIER', 'PREP', 'MANAGER_ON_DUTY']);

type ShiftWithAttendance = Shift & {
  staff: Pick<User, 'displayName' | 'role'>;
  attendanceLog: AttendanceLog | null;
};

function shiftDto(s: ShiftWithAttendance) {
  const a = s.attendanceLog;
  return {
    id: s.id,
    staffId: s.staffId,
    staffName: s.staff.displayName,
    date: s.shiftDate.toISOString().slice(0, 10),
    start: hhmm(s.startTime),
    end: hhmm(s.endTime),
    startsAt: s.startTime,
    duty: s.duty,
    isHeadShift: s.isHeadShift,
    attendance: a && {
      id: a.id,
      status: a.status,
      clockInAt: a.clockInAt,
      clockOutAt: a.clockOutAt,
      late: a.clockInAt.getTime() > s.startTime.getTime() + LATE_GRACE_MS,
    },
  };
}

const shiftInclude = {
  staff: { select: { displayName: true, role: true } },
  attendanceLog: true,
} satisfies Prisma.ShiftInclude;

/** Convert a form (date + HH:mm range in Bangkok) to stored instants. An end <= start means "past midnight". */
function toInstants(date: string, start: string, end: string) {
  const startTime = bangkokInstant(date, start);
  let endTime = bangkokInstant(date, end);
  if (endTime <= startTime) endTime = new Date(endTime.getTime() + 24 * 60 * 60 * 1000);
  return { startTime, endTime };
}

// ---------- staff: my shift, clock in / out --------------------------------------------

async function myShiftToday(userId: string) {
  return prisma.shift.findFirst({
    where: { staffId: userId, shiftDate: shiftDateValue(bangkokDateString()) },
    include: shiftInclude,
  });
}

// GET /api/shifts/me/today
shiftsRouter.get('/me/today', requireRole(['STAFF']), async (req, res) => {
  const today = bangkokDateString();
  const [mine, head] = await Promise.all([
    myShiftToday(req.user!.id),
    prisma.shift.findFirst({
      where: { shiftDate: shiftDateValue(today), isHeadShift: true },
      include: { staff: { select: { displayName: true } } },
    }),
  ]);
  res.json({
    date: today,
    shift: mine ? shiftDto(mine) : null,
    isHeadShift: !!mine?.isHeadShift,
    headShiftName: head?.staff.displayName ?? null,
  });
});

// POST /api/shifts/clock-in
shiftsRouter.post('/clock-in', requireRole(['STAFF']), async (req, res) => {
  const shift = await myShiftToday(req.user!.id);
  if (!shift) throw new HttpError(404, 'You have no shift scheduled today');
  if (shift.attendanceLog) throw new HttpError(409, 'You have already clocked in for this shift');

  const now = new Date();
  // The HeadShift is the verifier, so their own clock-in is verified on the spot (and audited).
  const selfVerified = shift.isHeadShift;

  await prisma.$transaction(async (tx) => {
    const log = await tx.attendanceLog.create({
      data: {
        shiftId: shift.id,
        staffId: shift.staffId,
        clockInAt: now,
        status: selfVerified ? 'VERIFIED' : 'PENDING',
        verifiedById: selfVerified ? shift.staffId : null,
        verifiedAt: selfVerified ? now : null,
        note: selfVerified ? 'Self-verified (HeadShift)' : null,
      },
    });
    if (selfVerified) {
      await tx.auditLog.create({
        data: {
          actorId: shift.staffId,
          action: 'SHIFT_VERIFY',
          entityType: 'AttendanceLog',
          entityId: log.id,
          reason: 'HeadShift clock-in (self-verified)',
        },
      });
    }
  });

  if (!selfVerified) {
    // Tell today's HeadShift (best effort; never fails the clock-in).
    const head = await prisma.shift.findFirst({
      where: { shiftDate: shift.shiftDate, isHeadShift: true },
      include: { staff: { select: { lineUserId: true } } },
    });
    void pushFlex(head?.staff.lineUserId, clockInRequestFlex(shift.staff.displayName, hhmm(now), shift.duty.replace('_', ' ')));
  }

  const fresh = await myShiftToday(req.user!.id);
  res.status(201).json({ shift: shiftDto(fresh!) });
});

// POST /api/shifts/clock-out
shiftsRouter.post('/clock-out', requireRole(['STAFF']), async (req, res) => {
  const shift = await myShiftToday(req.user!.id);
  const log = shift?.attendanceLog;
  if (!shift || !log) throw new HttpError(409, 'You have not clocked in');
  if (log.status === 'REJECTED') throw new HttpError(409, 'Your clock-in was rejected');

  const updated = await prisma.attendanceLog.updateMany({
    where: { id: log.id, clockOutAt: null },
    data: { clockOutAt: new Date() },
  });
  if (updated.count === 0) throw new HttpError(409, 'You have already clocked out');

  const fresh = await myShiftToday(req.user!.id);
  res.json({ shift: shiftDto(fresh!) });
});

// ---------- HeadShift approvals (dynamic check against today's shifts) ----------------------

// GET /api/shifts/approvals — pending clock-ins for today
shiftsRouter.get('/approvals', verifyHeadShift, async (req, res) => {
  const shifts = await prisma.shift.findMany({
    where: {
      shiftDate: shiftDateValue(bangkokDateString()),
      staffId: { not: req.user!.id },
      attendanceLog: { is: { status: 'PENDING' } },
    },
    include: shiftInclude,
    orderBy: { startTime: 'asc' },
  });
  res.json({ approvals: shifts.map(shiftDto) });
});

async function decide(attendanceId: string, actorId: string, decision: 'VERIFIED' | 'REJECTED', note?: string) {
  const today = shiftDateValue(bangkokDateString());
  const log = await prisma.attendanceLog.findUnique({ where: { id: attendanceId }, include: { shift: true } });
  if (!log) throw new HttpError(404, 'Attendance record not found');
  if (log.staffId === actorId) throw new HttpError(403, 'You cannot approve your own clock-in');
  if (log.shift.shiftDate.getTime() !== today.getTime()) throw new HttpError(409, 'Only same-day clock-ins can be decided');

  await prisma.$transaction(async (tx) => {
    // compare-and-set: two taps / two devices can't both decide
    const r = await tx.attendanceLog.updateMany({
      where: { id: attendanceId, status: 'PENDING' },
      data: { status: decision, verifiedById: actorId, verifiedAt: new Date(), note: note ?? null },
    });
    if (r.count === 0) throw new HttpError(409, `Already ${log.status}`);
    await tx.auditLog.create({
      data: {
        actorId,
        action: decision === 'VERIFIED' ? 'SHIFT_VERIFY' : 'SHIFT_REJECT',
        entityType: 'AttendanceLog',
        entityId: attendanceId,
        reason: note ?? null,
        metadata: { staffId: log.staffId, shiftId: log.shiftId },
      },
    });
  });
}

shiftsRouter.post('/attendance/:id/verify', verifyHeadShift, async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  await decide(id, req.user!.id, 'VERIFIED');
  res.json({ ok: true });
});

shiftsRouter.post('/attendance/:id/reject', verifyHeadShift, async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const { note } = z.object({ note: z.string().trim().max(200).optional() }).parse(req.body ?? {});
  await decide(id, req.user!.id, 'REJECTED', note);
  res.json({ ok: true });
});

// The CASHIER role is the shared counter (POS) login, not a person: it is never rostered, so it is left out of the schedule,
// the payroll export and the "staff on shift" numbers. Real counter staff are STAFF accounts whose shift duty is Cashier.
const NOT_POS_ACCOUNT = { staff: { role: { not: 'CASHIER' as const } } };
const POS_ACCOUNT_MESSAGE = 'A counter (POS) account is not a person and has no shifts: schedule the person\'s own staff account instead';

// ---------- manager: weekly schedule ---------------------------------------------------------

// GET /api/shifts?week=YYYY-MM-DD  (any date inside the wanted Mon-Sun week; default today)
shiftsRouter.get('/', requireRole([...MANAGERS]), async (req, res) => {
  const { week } = z.object({ week: dateStr.optional() }).parse(req.query);
  const today = bangkokDateString();
  const monday = weekStart(week ?? today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  const [shifts, staff] = await Promise.all([
    prisma.shift.findMany({
      where: { shiftDate: { gte: shiftDateValue(days[0]), lte: shiftDateValue(days[6]) }, ...NOT_POS_ACCOUNT },
      include: shiftInclude,
      orderBy: [{ shiftDate: 'asc' }, { startTime: 'asc' }],
    }),
    prisma.user.findMany({
      where: { isActive: true, role: { in: ['STAFF', 'MANAGER'] } },
      select: { id: true, displayName: true, role: true },
      orderBy: { displayName: 'asc' },
    }),
  ]);

  res.json({ today, weekStart: monday, days, staff, shifts: shifts.map(shiftDto) });
});

const shiftBody = z.object({
  staffId: z.string().uuid(),
  date: dateStr,
  start: timeStr,
  end: timeStr,
  duty,
  isHeadShift: z.boolean().default(false),
});

/** One HeadShift per day: promoting a shift demotes the others of that date. */
async function applyHeadShift(tx: Prisma.TransactionClient, shiftId: string, date: string, isHead: boolean) {
  if (isHead) {
    await tx.shift.updateMany({ where: { shiftDate: shiftDateValue(date), id: { not: shiftId } }, data: { isHeadShift: false } });
  }
}

// POST /api/shifts — assign a shift
shiftsRouter.post('/', requireRole([...MANAGERS]), async (req, res) => {
  const b = shiftBody.parse(req.body);
  const staff = await prisma.user.findUnique({ where: { id: b.staffId }, select: { isActive: true, role: true } });
  if (!staff?.isActive) throw new HttpError(400, 'Unknown or inactive staff member');
  if (staff.role === 'CASHIER') throw new HttpError(400, POS_ACCOUNT_MESSAGE);
  const existing = await prisma.shift.findFirst({ where: { staffId: b.staffId, shiftDate: shiftDateValue(b.date) } });
  if (existing) throw new HttpError(409, 'This person already has a shift on that day');

  const { startTime, endTime } = toInstants(b.date, b.start, b.end);
  const created = await prisma.$transaction(async (tx) => {
    const s = await tx.shift.create({
      data: {
        staffId: b.staffId,
        shiftDate: shiftDateValue(b.date),
        startTime,
        endTime,
        duty: b.duty,
        isHeadShift: b.isHeadShift,
        createdById: req.user!.id,
      },
      include: shiftInclude,
    });
    await applyHeadShift(tx, s.id, b.date, b.isHeadShift);
    return s;
  });
  res.status(201).json({ shift: shiftDto(created) });
});

// PATCH /api/shifts/:id
shiftsRouter.patch('/:id', requireRole([...MANAGERS]), async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const b = shiftBody.partial().parse(req.body);
  const current = await prisma.shift.findUnique({ where: { id }, include: { attendanceLog: true } });
  if (!current) throw new HttpError(404, 'Shift not found');

  const date = b.date ?? current.shiftDate.toISOString().slice(0, 10);
  const staffId = b.staffId ?? current.staffId;
  if (current.attendanceLog && (b.date || b.staffId)) {
    throw new HttpError(409, 'Cannot move or reassign a shift that already has a clock-in');
  }
  if (b.staffId && b.staffId !== current.staffId) {
    const target = await prisma.user.findUnique({ where: { id: b.staffId }, select: { isActive: true, role: true } });
    if (!target?.isActive) throw new HttpError(400, 'Unknown or inactive staff member');
    if (target.role === 'CASHIER') throw new HttpError(400, POS_ACCOUNT_MESSAGE);
  }
  if (b.date || b.staffId) {
    const clash = await prisma.shift.findFirst({ where: { staffId, shiftDate: shiftDateValue(date), id: { not: id } } });
    if (clash) throw new HttpError(409, 'This person already has a shift on that day');
  }

  const times = b.start || b.end || b.date ? toInstants(date, b.start ?? hhmm(current.startTime), b.end ?? hhmm(current.endTime)) : null;
  const updated = await prisma.$transaction(async (tx) => {
    const s = await tx.shift.update({
      where: { id },
      data: {
        staffId,
        shiftDate: shiftDateValue(date),
        duty: b.duty,
        isHeadShift: b.isHeadShift,
        ...(times ?? {}),
      },
      include: shiftInclude,
    });
    await applyHeadShift(tx, id, date, s.isHeadShift);
    return s;
  });
  res.json({ shift: shiftDto(updated) });
});

// DELETE /api/shifts/:id — rosters may be removed; anything with attendance is kept for payroll.
shiftsRouter.delete('/:id', requireRole([...MANAGERS]), async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const shift = await prisma.shift.findUnique({ where: { id }, include: { attendanceLog: true } });
  if (!shift) throw new HttpError(404, 'Shift not found');
  if (shift.attendanceLog) throw new HttpError(409, 'This shift has a clock-in record and cannot be removed');
  await prisma.shift.delete({ where: { id } });
  res.json({ ok: true });
});

// GET /api/shifts/payroll.csv?from=YYYY-MM-DD&to=YYYY-MM-DD
shiftsRouter.get('/payroll.csv', requireRole([...MANAGERS]), async (req, res) => {
  const q = z.object({ from: dateStr, to: dateStr }).parse(req.query);
  if (q.to < q.from) throw new HttpError(400, '"to" must not be before "from"');

  const shifts = await prisma.shift.findMany({
    where: { shiftDate: { gte: shiftDateValue(q.from), lte: shiftDateValue(q.to) }, ...NOT_POS_ACCOUNT },
    include: shiftInclude,
    orderBy: [{ shiftDate: 'asc' }, { staff: { displayName: 'asc' } }],
  });

  const header = ['Date', 'Staff', 'Duty', 'HeadShift', 'Scheduled start', 'Scheduled end', 'Clock in', 'Clock out', 'Status', 'Payable hours'];
  const rows = shifts.map((s) => {
    const a = s.attendanceLog;
    // Only HeadShift/manager-verified time is payable.
    const hours = a?.status === 'VERIFIED' && a.clockOutAt ? (a.clockOutAt.getTime() - a.clockInAt.getTime()) / 3_600_000 : 0;
    return [
      s.shiftDate.toISOString().slice(0, 10),
      s.staff.displayName,
      s.duty,
      s.isHeadShift ? 'YES' : '',
      hhmm(s.startTime),
      hhmm(s.endTime),
      a ? hhmm(a.clockInAt) : '',
      a?.clockOutAt ? hhmm(a.clockOutAt) : '',
      a?.status ?? 'NO CLOCK-IN',
      hours.toFixed(2),
    ];
  });

  res
    .status(200)
    .set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="payroll_${q.from}_${q.to}.csv"`,
    })
    .send(toCsv(header, rows));
});
