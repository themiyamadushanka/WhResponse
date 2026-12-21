import { WhResponse } from 'whresponse';

const bot = new WhResponse({
  qr: 'terminal',
  languages: ['en-US', 'si-LK'],
  autoAnswer: true,
  greeting: 'Hello, this is an AI assistant. This call will be transcribed. How can I help?',
  instructions: 'Keep answers short and friendly.',
  speech: {
    provider: 'azure',
    key: process.env.AZURE_SPEECH_KEY,
    region: process.env.AZURE_SPEECH_REGION,
  },
  ai: {
    provider: 'azure',
    endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    key: process.env.AZURE_OPENAI_API_KEY,
    model: process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-5-mini',
  },
});
bot.on('connected', () => console.log('WhatsApp linked'));
bot.on('callEnded', () => console.log('Call ended'));
bot.on('error', error => console.error(error.message));
process.once('SIGINT', () => void bot.stop());
process.once('SIGTERM', () => void bot.stop());
await bot.start();
