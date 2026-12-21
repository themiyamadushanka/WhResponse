export { schedule } from './schedule.js';
export { clinicRequest } from './routes.js';
export const navigation =
  '<nav><a href="/hospital" target="_blank" rel="noopener">Appointments</a></nav>';
export async function welcome(speech, synthesizeGreeting) {
  const english = await synthesizeGreeting(speech, {
    voice: 'en-US-JennyNeural',
    text:
      process.env.HOSPITAL_GREETING_EN ||
      'Hello, I’m the automated booking assistant. Which doctor would you like to see?',
  });
  const sinhala = await synthesizeGreeting(speech, {
    voice: 'si-LK-ThiliniNeural',
    text:
      process.env.HOSPITAL_GREETING_SI ||
      'ආයුබෝවන්! සිංහලෙන් හෝ ඉංග්‍රීසියෙන් ඩොක්ටර්ගේ නම කියන්න.',
  });
  return Buffer.concat([english, Buffer.alloc(6400), sinhala]);
}
