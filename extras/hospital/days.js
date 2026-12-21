import { doctors, hours } from './schedule.js';

const weekdays = [
  'ඉරිදා',
  'සඳුදා',
  'අඟහරුවාදා',
  'බදාදා',
  'බ්‍රහස්පතින්දා',
  'සිකුරාදා',
  'සෙනසුරාදා',
];
const weekday = (date) => weekdays[new Date(date + 'T00:00:00Z').getUTCDay()];

export const dayHints = [
  'ඩොක්ටර් මායා',
  'මායා සිල්වා',
  'ඉන්න දවස්',
  'මොන දවස්වලද',
  'කවද්ද',
  'අනිද්දා',
  'පළවෙනි එක',
  'දෙවෙනි එක',
  'තුන්වෙනි එක',
  ...weekdays,
];

export function availableDays(store, doctor, dates, after) {
  const result = [];
  for (const date of dates) {
    if (after && date <= after) continue;
    if (hours.some((time) => store.slot(doctor, date, time)?.free)) result.push(date);
    if (result.length === 3) break;
  }
  return result;
}

export function dayLabel(date, dates, si, spokenDate) {
  if (!si) return spokenDate(date, false);
  const relative = ['අද', 'හෙට', 'අනිද්දා'][dates.indexOf(date)];
  return (relative || spokenDate(date, true)) + ' ' + weekday(date);
}
