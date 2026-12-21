import { mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const doctors = [
  {
    id: 'maya',
    name: 'Maya Silva',
    si: 'මායා සිල්වා',
    field: 'General medicine',
    specialty: 'සාමාන්‍ය වෛද්‍ය',
  },
  {
    id: 'kamal',
    name: 'Kamal Perera',
    si: 'කමල් පෙරේරා',
    field: 'Cardiology',
    specialty: 'හෘද රෝග',
  },
  {
    id: 'nilu',
    name: 'Nilu Fernando',
    si: 'නිලූ ප්‍රනාන්දු',
    field: 'Paediatrics',
    specialty: 'ළමා රෝග',
  },
];
export const hours = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];
const days = 14;
export function schedule(
  dir = join(homedir(), '.local/share/whresponse/demo'),
  now = () => new Date(),
) {
  const local = () => new Date(now().getTime() + 330 * 60000).toISOString();
  function dates() {
    const today = Date.parse(local().slice(0, 10) + 'T00:00:00Z');
    return Array.from({ length: days }, (_, n) =>
      new Date(today + n * 86400000).toISOString().slice(0, 10),
    );
  }
  function slot(doctor, date, time) {
    if (!doctors.some((d) => d.id === doctor) || !dates().includes(date) || !hours.includes(time))
      return null;
    const file = join(dir, date + '-' + doctor + '-' + time.slice(0, 2) + '.json');
    let booking;
    try {
      booking = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (time === '10:00') booking = { name: 'Demo guest', ref: 'Sample', source: 'Example' };
    const past = date + 'T' + time <= local().slice(0, 16);
    return { time, booking, past, free: !past && !booking };
  }
  function day(date) {
    const range = dates();
    if (!range.includes(date)) return null;
    return {
      date,
      dates: range,
      doctors: doctors.map((d) => ({ ...d, slots: hours.map((t) => slot(d.id, date, t)) })),
    };
  }
  function reserve({ doctor, date, time, name }, source = 'Call') {
    if (!slot(doctor, date, time)?.free || !validName(name)) return null;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, randomUUID());
    const booking = {
      doctor,
      date,
      time,
      name: name.trim(),
      source,
      ref: date.slice(5).replace('-', '') + '-' + doctor[0].toUpperCase() + time.slice(0, 2),
    };
    writeFileSync(tmp, JSON.stringify(booking), { flag: 'wx', mode: 0o600 });
    try {
      // Publish a complete record only if no other caller won the slot.
      linkSync(tmp, join(dir, date + '-' + doctor + '-' + time.slice(0, 2) + '.json'));
      return booking;
    } catch (e) {
      if (e.code === 'EEXIST') return null;
      throw e;
    } finally {
      unlinkSync(tmp);
    }
  }
  return { dates, slot, day, reserve };
}
export function validName(name) {
  return typeof name === 'string' && /^[\p{L}][\p{L}\p{M}\u200d .'-]{0,49}$/u.test(name.trim());
}
