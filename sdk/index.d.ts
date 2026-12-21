/// <reference types="node" />
import { EventEmitter } from 'node:events';
import type { BrowserContext, Page } from 'playwright';

export type Language = 'si-LK' | 'en-US';
export type Turn = {
  text: string;
  language: Language;
  messages: {role: string; content: string}[];
  signal: AbortSignal;
};
export interface Options {
  qr?: 'terminal' | 'web' | 'custom';
  dashboard?: { password: string; port?: number };
  profile?: string;
  headless?: boolean;
  autoAnswer?: boolean;
  autoHangup?: boolean;
  greeting?: string;
  instructions?: string;
  languages?: Language[];
  speech?: { provider?: 'azure'; key: string; region: string };
  ai?: { provider: 'azure'; key: string; endpoint: string; model?: string; geminiKey?: string }
    | ((turn: Turn) => Promise<string> | string);
}
export type Call = {
  signal: AbortSignal;
  speak(text: string, language?: Language): Promise<void>;
};
type SpeechEvent = { text: string; call: Call };
export class WhResponse extends EventEmitter<{
  dashboard: [string];
  qr: [Buffer];
  qrCleared: [];
  connected: [];
  disconnected: [];
  status: [string];
  incomingCall: [{ answer(): void }];
  call: [Call];
  transcript: [SpeechEvent];
  partial: [SpeechEvent];
  response: [SpeechEvent];
  callEnded: [];
  error: [Error];
}> {
  constructor(options?: Options);
  readonly dashboardUrl: string | undefined;
  start(): Promise<this>;
  stop(): Promise<void>;
}
export class WhatsAppVoice extends EventEmitter {
  constructor(options?: {profile?: string; headless?: boolean});
  page?: Page;
  context?: BrowserContext;
  connect(): Promise<void>;
  close(): Promise<void>;
  inspect(): Promise<unknown>;
}
export default WhatsAppVoice;
