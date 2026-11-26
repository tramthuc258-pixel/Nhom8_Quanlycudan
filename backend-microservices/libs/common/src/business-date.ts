const vietnamCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric', month: '2-digit', day: '2-digit',
});

/** A PostgreSQL DATE is represented at UTC midnight of the Vietnamese date. */
export function businessDate(now = new Date()): Date {
  return new Date(vietnamCalendar.format(now) + 'T00:00:00.000Z');
}
