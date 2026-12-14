import * as cheerio from 'cheerio';
import { store } from '../db/store.js';
import {
  fetchDuckDuckGoResults,
  fetchMarkdown,
  fetchTweets,
  fetchWeatherForecast,
  fetchWikipediaSummary,
} from './content.js';

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

interface TelegramMessage {
  message_id: number;
  chat: { id: number };
  text?: string;
}

let running = false;
const rateLimits = new Map<number, number>();
const lastMessage = new Map<number, number>();

function checkTelegramRateLimit(chatId: number): boolean {
  let limit = rateLimits.get(chatId) ?? 0;
  if (limit === 0) {
    limit = 5;
  }

  const lastTime = lastMessage.get(chatId) ?? 0;
  if (Date.now() - lastTime < 60 * 60 * 1000) {
    const remaining = rateLimits.get(chatId) ?? 0;
    if (remaining <= 0) {
      return false;
    }
    rateLimits.set(chatId, remaining - 1);
  } else {
    rateLimits.set(chatId, limit - 1);
  }

  lastMessage.set(chatId, Date.now());
  return true;
}

function sanitizeContent(content: string): string {
  let cleaned = content.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  cleaned = cleaned.replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
  return cleaned || 'Message content was empty after sanitization';
}

function splitIntoChunks(text: string, chunkSize: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}

async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string
): Promise<void> {
  const sanitized = sanitizeContent(text);
  try {
    const resp = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: sanitized,
          parse_mode: 'Markdown',
        }),
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!resp.ok) {
      const errText = await resp.text();
      console.error('Error sending Telegram message:', errText);
    }
  } catch (err) {
    console.error('Error sending Telegram message:', err);
  }
  lastMessage.set(chatId, Date.now());
}

async function fetchDetailedWikiContent(
  langCode: string,
  query: string
): Promise<string> {
  const contentURL = `https://${encodeURIComponent(langCode)}.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(query)}`;
  const resp = await fetch(contentURL, {
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`Wikipedia API returned status ${resp.status}`);
  }

  const html = await resp.text();
  const $ = cheerio.load(html);
  const parts: string[] = [`*Wikipedia Article: ${query}*\n\n`];
  const processedSections = new Set<string>();

  $('section').each((_, s) => {
    const sec = $(s);
    if (
      sec.hasClass('references') ||
      sec.hasClass('notes') ||
      sec.hasClass('see_also') ||
      sec.hasClass('bibliography') ||
      sec.hasClass('external_links')
    ) {
      return;
    }

    const title = sec.find('h1, h2, h3, h4, h5, h6').text();
    if (title) {
      if (processedSections.has(title)) {
        return;
      }
      processedSections.add(title);
      parts.push(`*${title}*\n`);
    }

    sec.find('p').each((_, p) => {
      const pEl = $(p);
      pEl.find('sup').remove();
      const text = pEl.text().trim();
      if (text) {
        parts.push(`${text}\n\n`);
      }
    });
  });

  parts.push(
    `\n[Read more on Wikipedia](https://${langCode}.wikipedia.org/wiki/${query})`
  );
  return parts.join('');
}

async function handleTelegramMessage(
  token: string,
  message: TelegramMessage
): Promise<void> {
  const chatId = message.chat.id;
  const text = (message.text || '').trim();
  if (!text) return;

  if (text.startsWith('/')) {
    const spaceIdx = text.indexOf(' ');
    const command = (
      spaceIdx === -1 ? text.slice(1) : text.slice(1, spaceIdx)
    ).split('@')[0];
    const args = spaceIdx === -1 ? '' : text.slice(spaceIdx + 1).trim();

    switch (command) {
      case 'start':
        await sendTelegramMessage(
          token,
          chatId,
          `neo146 provides a minimal (and experimental!) information gateway that serves as an emergency network connection method inspired by dial-up, allowing you to access content via certain protocols. The current implementations are HTTP-SMS gateway, HTTP-Markdown gateway and Telegram gateway.\n\nSend /help for available options.\n\nRunning this service costs about 20 EUR per month. For a better experience and support the service, please consider subscribing.\n\nhttps://buymeacoffee.com/ooguz`
        );
        return;
      case 'help':
        await sendTelegramMessage(
          token,
          chatId,
          `Available commands:\n/url <url> - Convert webpage to Markdown\n/twitter <username> - Get last 5 tweets\n/search <query> - Search the web\n/wiki <lang> <query> - Get Wikipedia summary\n/weather <location> - Get weather forecast\n/subscribe <email> - Subscribe to the service`
        );
        return;
      case 'url': {
        if (!args) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide a URL. Usage: /url <url>'
          );
          return;
        }
        if (!checkTelegramRateLimit(chatId)) {
          await sendTelegramMessage(
            token,
            chatId,
            'Rate limit exceeded. Please try again later.'
          );
          return;
        }
        try {
          const md = await fetchMarkdown(args);
          for (const chunk of splitIntoChunks(sanitizeContent(md), 4000)) {
            await sendTelegramMessage(token, chatId, chunk);
          }
        } catch (err) {
          await sendTelegramMessage(
            token,
            chatId,
            `Error fetching markdown: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }
      case 'twitter': {
        if (!args) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide a username. Usage: /twitter <username>'
          );
          return;
        }
        if (!checkTelegramRateLimit(chatId)) {
          await sendTelegramMessage(
            token,
            chatId,
            'Rate limit exceeded. Please try again later.'
          );
          return;
        }
        try {
          const tweets = await fetchTweets(args, 10);
          for (const chunk of splitIntoChunks(tweets, 4000)) {
            await sendTelegramMessage(token, chatId, chunk);
          }
        } catch (err) {
          await sendTelegramMessage(
            token,
            chatId,
            `Error fetching tweets: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }
      case 'search': {
        if (!args) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide a search query. Usage: /search <query>'
          );
          return;
        }
        if (!checkTelegramRateLimit(chatId)) {
          await sendTelegramMessage(
            token,
            chatId,
            'Rate limit exceeded. Please try again later.'
          );
          return;
        }
        try {
          const results = await fetchDuckDuckGoResults(args);
          for (const chunk of splitIntoChunks(results, 4000)) {
            await sendTelegramMessage(token, chatId, chunk);
          }
        } catch (err) {
          await sendTelegramMessage(
            token,
            chatId,
            `Error fetching search results: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }
      case 'wiki': {
        const parts = args.split(/\s+/);
        if (parts.length < 2) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide language code and query. Usage: /wiki <lang> <query>'
          );
          return;
        }
        const langCode = parts[0];
        const query = args.slice(langCode.length).trim();
        if (!checkTelegramRateLimit(chatId)) {
          await sendTelegramMessage(
            token,
            chatId,
            'Rate limit exceeded. Please try again later.'
          );
          return;
        }
        let content: string;
        try {
          content = await fetchDetailedWikiContent(langCode, query);
        } catch {
          try {
            const summary = await fetchWikipediaSummary(query, langCode);
            content = `*Wikipedia Article: ${query}*\n\n${summary}`;
          } catch (err) {
            await sendTelegramMessage(
              token,
              chatId,
              `Error fetching Wikipedia content: ${err instanceof Error ? err.message : String(err)}`
            );
            return;
          }
        }
        const chunks = splitIntoChunks(content, 4000);
        for (let i = 0; i < chunks.length; i++) {
          const msg =
            chunks.length > 1
              ? `Page ${i + 1}/${chunks.length}\n\n${chunks[i]}`
              : chunks[i];
          await sendTelegramMessage(token, chatId, msg);
        }
        return;
      }
      case 'weather': {
        if (!args) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide a location. Usage: /weather <location>'
          );
          return;
        }
        if (!checkTelegramRateLimit(chatId)) {
          await sendTelegramMessage(
            token,
            chatId,
            'Rate limit exceeded. Please try again later.'
          );
          return;
        }
        try {
          const forecast = await fetchWeatherForecast(args);
          for (const chunk of splitIntoChunks(forecast, 4000)) {
            await sendTelegramMessage(token, chatId, chunk);
          }
        } catch (err) {
          await sendTelegramMessage(
            token,
            chatId,
            `Error fetching weather forecast: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }
      case 'subscribe': {
        if (!args) {
          await sendTelegramMessage(
            token,
            chatId,
            'Please provide your email. Usage: /subscribe <email>'
          );
          return;
        }
        const subId = `tg_${chatId}_${Math.floor(Date.now() / 1000)}`;
        store.saveSubscription(
          subId,
          args,
          'active',
          new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        );
        rateLimits.set(chatId, 20);
        await sendTelegramMessage(
          token,
          chatId,
          'Your subscription has been activated. You now have a limit of 20 messages per hour.'
        );
        return;
      }
      default:
        await sendTelegramMessage(
          token,
          chatId,
          'Unknown command. Use /help to see available commands.'
        );
        return;
    }
  }

  if (text.startsWith('http://') || text.startsWith('https://')) {
    if (!checkTelegramRateLimit(chatId)) {
      await sendTelegramMessage(
        token,
        chatId,
        'Rate limit exceeded. Please try again later.'
      );
      return;
    }
    try {
      const md = await fetchMarkdown(text);
      for (const chunk of splitIntoChunks(sanitizeContent(md), 4000)) {
        await sendTelegramMessage(token, chatId, chunk);
      }
    } catch (err) {
      await sendTelegramMessage(
        token,
        chatId,
        `Error fetching markdown: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    return;
  }

  await sendTelegramMessage(
    token,
    chatId,
    'Please use commands to interact with the bot. Use /help to see available commands.'
  );
}

export function startTelegramBot(): void {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log(
      'Telegram bot disabled: TELEGRAM_BOT_TOKEN environment variable is not set'
    );
    return;
  }

  if (running) return;
  running = true;
  console.log('Starting Telegram bot...');

  let offset = 0;
  const poll = async () => {
    while (running) {
      try {
        const resp = await fetch(
          `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=60`,
          { signal: AbortSignal.timeout(65000) }
        );
        if (!resp.ok) {
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
        const data = (await resp.json()) as {
          ok: boolean;
          result?: TelegramUpdate[];
        };
        if (data.ok && Array.isArray(data.result)) {
          for (const update of data.result) {
            offset = update.update_id + 1;
            if (update.message) {
              await handleTelegramMessage(token, update.message);
            }
          }
        }
      } catch {
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };

  void poll();
}

export function stopTelegramBot(): void {
  running = false;
}
