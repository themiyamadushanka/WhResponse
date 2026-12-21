import { openAIConfig, streamReply } from '../src/assistant.js';
import { aiSettings } from '../src/speech-settings.js';

try {
  const config = openAIConfig(process.env);
  console.log('Checking Azure OpenAI…');
  await streamReply(
    config,
    [{ role: 'user', content: 'Reply only OK.' }],
    new AbortController().signal,
    () => {},
  );
  await aiSettings().save(process.env);
  console.log('Azure OpenAI verified and saved. Start with npm run ai');
} catch (error) {
  const status = error.message.match(/Azure OpenAI HTTP (\d+)/)?.[1];
  const hints = {
    401: 'Check the OpenAI key and resource endpoint. Do not use the Speech key.',
    403: 'Check resource access and network restrictions.',
    404: 'Check the deployment name and endpoint.',
    429: 'Check quota or try again later.',
  };
  console.error(
    'Settings not saved.',
    status
      ? 'HTTP ' + status + ' ' + (hints[status] || 'Check deployment support.')
      : error.message,
  );
  process.exitCode = 1;
}
