import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

const isProd = process.env.NODE_ENV === 'production';

if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24)) {
  throw new Error('Production error: JWT_SECRET environment variable must be set and at least 24 characters long.');
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  allowedOrigins: Array.from(
    new Set([
      ...(process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((o) => o.trim().replace(/\/$/, ''))
        .filter(Boolean),
      'https://krikbuzz-live-orcin.vercel.app',
      'https://krikbuzz-live.vercel.app'
    ])
  ),
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production',
  dbPath: process.env.DB_PATH
    ? path.resolve(ROOT_DIR, process.env.DB_PATH)
    : path.join(ROOT_DIR, 'data', 'krikbuzz.db'),
  adminEmail: (process.env.ADMIN_EMAIL || (isProd ? '' : 'admin@krikbuzz.live')).toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || (isProd ? '' : 'admin123'),
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  modEmail: (process.env.MOD_EMAIL || (isProd ? '' : 'mod@krikbuzz.live')).toLowerCase(),
  modPassword: process.env.MOD_PASSWORD || (isProd ? '' : 'mod123'),
  simIntervalMs: Math.max(500, Number(process.env.SIM_INTERVAL_MS || 2500)),
  redisUrl: process.env.REDIS_URL || '',
  instanceId: process.env.INSTANCE_ID || `inst-${process.pid}`,
  llm: {
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openRouterKey: process.env.OPENROUTER_API_KEY || '',
    openRouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free'
  },
  chatRateLimit: {
    maxMessages: 5,
    windowMs: 10_000
  }
};
