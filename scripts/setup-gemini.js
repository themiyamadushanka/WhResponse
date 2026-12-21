import { geminiSettings } from '../src/speech-settings.js';
import { geminiText } from '../src/gemini.js';

const key = process.env.GEMINI_API_KEY.trim();
delete process.env.GEMINI_API_KEY;
try {
  await geminiText(
    key,
    [{ content: 'Answer briefly.' }, { role: 'user', content: 'Say OK.' }],
    AbortSignal.timeout(15000),
  );
  await geminiSettings().save({ key });
  console.log('Gemini text verified and key saved. Run npm run gemini');
} catch (error) {
  console.error(
    'Key not saved.',
    /^HTTP \d+$/.test(error.message) ? error.message : 'Check network and model availability.',
  );
  process.exitCode = 1;
}
