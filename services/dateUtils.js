// Parses the app's existing display date/time strings ("DD/MM/YYYY" + "h:mm AM/PM",
// as produced by formatDateDisplay/formatTimeDisplay in the frontend) back into a Date.
function parseDisplayDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;

  const dateMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(dateStr).trim());
  if (!dateMatch) return null;
  const [, dd, mm, yyyy] = dateMatch;

  const timeMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(timeStr).trim());
  if (!timeMatch) return null;
  let [, hh, min, ampm] = timeMatch;
  hh = parseInt(hh, 10);
  min = parseInt(min, 10);
  if (/pm/i.test(ampm) && hh !== 12) hh += 12;
  if (/am/i.test(ampm) && hh === 12) hh = 0;

  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), hh, min, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Like parseDisplayDateTime, but rejects values that only parse because the
// Date constructor rolls them over (31/02/2026, 10:75 AM, 13:00 PM).
function parseStrictDateTime(dateStr, timeStr) {
  if (typeof dateStr !== 'string' || typeof timeStr !== 'string') return null;
  const d = parseDisplayDateTime(dateStr, timeStr);
  if (!d) return null;
  const [dd, mm, yyyy] = dateStr.trim().split('/').map(Number);
  const [, hh, min] = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim()).map(Number);
  const real = d.getFullYear() === yyyy && d.getMonth() === mm - 1 && d.getDate() === dd
    && yyyy >= 2000 && yyyy <= 2100 && hh >= 1 && hh <= 12 && min <= 59;
  return real ? d : null;
}

// Days + hours only, e.g. "2d 3h", "5h", "1d". A partial hour rounds up,
// matching how late fees bill any started hour as a full hour.
function formatDurationLabel(ms) {
  if (ms <= 0) return '0h';
  const totalHours = Math.ceil(ms / 3600000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (!days) return `${hours}h`;
  return hours ? `${days}d ${hours}h` : `${days}d`;
}

module.exports = { parseDisplayDateTime, parseStrictDateTime, formatDurationLabel };
