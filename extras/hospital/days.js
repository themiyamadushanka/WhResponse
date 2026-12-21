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

export function dayQuestion(words, current) {
  if (
    !/මොන (?:දව|දින)|දවස්|දිනයන්|කවදා|කවද්ද|කවදද|කවද ඉන්|මොනදා|\b(?:what|which) (?:days?|dates?)\b|\bwhen (?:is|can|does)\b/u.test(
      words,
    )
  )
    return;
  // Leave requests with specific constraints or corrections to the interpreter.
  if (
    /\d|උදේ|හවස|සවස|හෙට|අද |අනිද්දා|නෙවෙයි|එපා|සතිය|morning|afternoon|week|tomorrow|today|\bnot\b/u.test(
      words,
    )
  )
    return;
  const tokens = words.split(' ');
  const matches = doctors.filter((d) =>
    [d.name.toLowerCase(), d.si].some((full) =>
      full.split(' ').some((name) => tokens.includes(name)),
    ),
  );
  if (matches.length === 1) return matches[0].id;
  if (!matches.length && current && !/ඩොක්ටර් |වෛද්‍ය |doctor |dr /u.test(words)) return current;
}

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

export function selectedDay(words, offered) {
  const choice = words.replace(/ (?:එක|දවස|දිනය|one|day)(?:ට)?(?: හොඳයි)?$/u, '');
  const index = [
    /^(?:පළමු|පලමු|පළවෙනි|පලවෙනි|පළවැනි|first|the first|1)$/u,
    /^(?:දෙවෙනි|දෙවැනි|දෙවන|second|the second|2)$/u,
    /^(?:තුන්වෙනි|තුන්වැනි|තෙවන|third|the third|3)$/u,
  ].findIndex((pattern) => pattern.test(choice));
  if (index >= 0) return offered[index];
  const matching = offered.filter((date) => weekday(date) === words.replace(/ට$/, ''));
  if (matching.length === 1) return matching[0];
}
