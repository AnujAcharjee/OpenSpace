import { env } from '@repo/env';

function parseUrls(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function toServiceUrls(urls: string[], fallback?: string): string[] {
  const list = urls.length ? urls : fallback ? [fallback] : [];
  if (!list.length) {
    throw new Error('Missing service URLs');
  }
  return list;
}

export function getHttpServiceUrls(): string[] {
  return toServiceUrls(parseUrls(env.HTTP_SERVICE_URLS), env.HTTP_SERVICE_URL);
}

export function getChatServiceUrls(): string[] {
  return toServiceUrls(parseUrls(env.CHAT_SERVICE_URLS), env.CHAT_SERVICE_URL);
}

export function getWsServiceUrls(): string[] {
  return toServiceUrls(parseUrls(env.WS_SERVICE_URLS), env.WS_SERVICE_URL);
}

