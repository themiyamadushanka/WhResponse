export { schedule } from './schedule.js';
export { clinicRequest } from './routes.js';
export const navigation =
  '<nav><a href="/hospital" target="_blank" rel="noopener">Appointments</a></nav>';
export async function welcome(speech, synthesizeGreeting) {
  const [first, sinhala] = await Promise.all([
    synthesizeGreeting(speech, {
      voice: 'en-US-JennyNeural',
      text:
        process.env.HOSPITAL_GREETING_EN ||
        'Welcome. For English, say English.',
    }),
    synthesizeGreeting(speech, {
      voice: 'si-LK-ThiliniNeural',
      text:
        process.env.HOSPITAL_GREETING_SI ||
        'ආයුබෝවන්! සිංහලෙන් කතා කරන්න, සිංහල කියන්න.',
    }),
  ]);
  const combine = (part) => Buffer.concat([part, Buffer.alloc(6400), first]);
  return typeof sinhala === 'function' ? () => combine(sinhala()) : combine(sinhala);
}
