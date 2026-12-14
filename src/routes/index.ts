import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { store } from '../db/store.js';
import type { SMSMessage } from '../providers/verimor.js';
import {
  fetchDuckDuckGoResults,
  fetchMarkdown,
  fetchTweets,
  fetchWeatherForecast,
  fetchWikipediaSummary,
} from '../services/content.js';
import {
  createSMSRequest,
  prepareAndSendSMS,
  sendSMS,
  type InboundSMSPayload,
} from '../services/sms.js';
import { isURL, splitAndEncodeMessage } from '../utils/message.js';
import {
  parsePayPalDate,
  verifyBuyMeACoffeeWebhook,
  verifyPayPalIPN,
} from '../utils/webhooks.js';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface BuyMeACoffeeWebhook {
  type: string;
  data: {
    psp_id: string;
    supporter_email: string;
    current_period_end: number;
    paused?: string;
    canceled?: string;
  };
}

const upload = multer();

export function createRouter(viewsDir: string): Router {
  const router = Router();

  const rootInfoText = fs.readFileSync(
    path.join(viewsDir, 'root_info.txt'),
    'utf-8'
  );
  const rootInfoHTML = fs.readFileSync(
    path.join(viewsDir, 'index.html'),
    'utf-8'
  );
  const swaggerUIHTML = fs.readFileSync(
    path.join(viewsDir, 'swagger.html'),
    'utf-8'
  );
  const openAPISpec = fs.readFileSync(
    path.join(viewsDir, 'openapi.json'),
    'utf-8'
  );

  // Documentation routes
  router.get('/', (req: Request, res: Response) => {
    const userAgent = (req.get('User-Agent') || '').toLowerCase();
    const isBrowser =
      userAgent.includes('firefox') ||
      userAgent.includes('chrome') ||
      userAgent.includes('safari') ||
      userAgent.includes('edge') ||
      userAgent.includes('opera');

    if (isBrowser) {
      res.status(200).type('text/html; charset=utf-8').send(rootInfoHTML);
      return;
    }

    res.status(200).type('text/plain; charset=utf-8').send(rootInfoText);
  });

  router.get(['/index.html', '/index.htm'], (_req: Request, res: Response) => {
    res.status(200).type('text/html; charset=utf-8').send(rootInfoHTML);
  });

  router.get('/index.txt', (_req: Request, res: Response) => {
    res.status(200).type('text/plain; charset=utf-8').send(rootInfoText);
  });

  router.get('/api/docs', (_req: Request, res: Response) => {
    res.status(200).type('application/json').send(openAPISpec);
  });

  router.get('/api/docs/ui', (_req: Request, res: Response) => {
    res.status(200).type('text/html; charset=utf-8').send(swaggerUIHTML);
  });

  // Content routes
  router.get('/uri2md', async (req: Request, res: Response) => {
    const uri = typeof req.query.uri === 'string' ? req.query.uri : '';
    if (!uri) {
      res.status(400).send('Missing uri parameter');
      return;
    }

    try {
      const markdown = await fetchMarkdown(uri);
      if (req.query.b64 === 'true') {
        res.send(Buffer.from(markdown, 'utf-8').toString('base64'));
        return;
      }
      res.type('text/plain; charset=utf-8').send(markdown);
    } catch (err) {
      res
        .status(500)
        .send(
          `Error fetching markdown: ${err instanceof Error ? err.message : String(err)}`
        );
    }
  });

  router.get('/twitter', async (req: Request, res: Response) => {
    const user = typeof req.query.user === 'string' ? req.query.user : '';
    if (!user) {
      res.status(400).send('Missing user parameter');
      return;
    }

    try {
      const tweets = await fetchTweets(user, 25);
      if (req.query.b64 === 'true') {
        res.send(Buffer.from(tweets, 'utf-8').toString('base64'));
        return;
      }
      res.type('text/plain; charset=utf-8').send(tweets);
    } catch (err) {
      res
        .status(500)
        .send(
          `Error fetching tweets: ${err instanceof Error ? err.message : String(err)}`
        );
    }
  });

  router.get('/ddg', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    if (!query) {
      res.status(400).send('Отсутствует параметр q');
      return;
    }

    try {
      const results = await fetchDuckDuckGoResults(query);
      if (req.query.b64 === 'true') {
        res.send(Buffer.from(results, 'utf-8').toString('base64'));
        return;
      }
      res.type('text/plain; charset=utf-8').send(results);
    } catch (err) {
      res
        .status(500)
        .send(
          `Error fetching search results: ${err instanceof Error ? err.message : String(err)}`
        );
    }
  });

  router.get('/wiki', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    if (!query) {
      res.status(400).send('Отсутствует параметр q');
      return;
    }

    const langCode =
      typeof req.query.lang === 'string' && req.query.lang
        ? req.query.lang
        : 'en';

    try {
      const summary = await fetchWikipediaSummary(query, langCode);
      if (req.query.b64 === 'true') {
        res.send(Buffer.from(summary, 'utf-8').toString('base64'));
        return;
      }
      res.type('text/plain; charset=utf-8').send(summary);
    } catch (err) {
      res
        .status(500)
        .send(
          `Error fetching Wikipedia summary: ${err instanceof Error ? err.message : String(err)}`
        );
    }
  });

  router.get('/weather', async (req: Request, res: Response) => {
    const location = typeof req.query.loc === 'string' ? req.query.loc : '';
    if (!location) {
      res.status(400).send('Missing loc parameter');
      return;
    }

    try {
      const forecast = await fetchWeatherForecast(location);
      res.type('text/plain; charset=utf-8').send(forecast);
    } catch (err) {
      res
        .status(500)
        .send(
          `Ошибка при получении прогноза погоды: ${err instanceof Error ? err.message : String(err)}`
        );
    }
  });

  // Webhook routes
  router.post('/webhook/buymeacoffee', (req: RawBodyRequest, res: Response) => {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const signature = req.get('X-Signature-Sha256');

    try {
      verifyBuyMeACoffeeWebhook(rawBody, signature);
    } catch (err) {
      res
        .status(400)
        .send(err instanceof Error ? err.message : String(err));
      return;
    }

    const webhook = req.body as BuyMeACoffeeWebhook;
    if (!webhook || !webhook.type || !webhook.data) {
      res.status(400).send('Invalid webhook payload');
      return;
    }

    switch (webhook.type) {
      case 'recurring_donation.started':
        store.saveSubscription(
          webhook.data.psp_id,
          webhook.data.supporter_email,
          'active',
          new Date(webhook.data.current_period_end * 1000)
        );
        break;
      case 'recurring_donation.updated':
        if (
          webhook.data.paused === 'true' ||
          webhook.data.canceled === 'true'
        ) {
          store.updateSubscriptionStatus(webhook.data.psp_id, 'inactive');
        }
        break;
      case 'recurring_donation.cancelled':
        store.updateSubscriptionStatus(webhook.data.psp_id, 'cancelled');
        break;
    }

    res.sendStatus(200);
  });

  router.post(
    '/webhook/paypal',
    upload.none(),
    async (req: RawBodyRequest, res: Response) => {
      const rawBody = req.rawBody ?? Buffer.from('');
      try {
        await verifyPayPalIPN(rawBody);
      } catch {
        res.status(400).send('Недействительный IPN');
        return;
      }

      const body = (req.body ?? {}) as Record<string, string>;
      const ipnType = body.txn_type || '';
      const subscriptionId = body.subscr_id || '';
      const payerEmail = body.payer_email || '';
      const subscriptionEnd = body.subscr_end || '';

      switch (ipnType) {
        case 'subscr_signup':
          store.saveSubscription(
            subscriptionId,
            payerEmail,
            'active',
            parsePayPalDate(subscriptionEnd)
          );
          break;
        case 'subscr_payment':
          store.updateSubscriptionStatus(subscriptionId, 'active');
          break;
        case 'subscr_cancel':
          store.updateSubscriptionStatus(subscriptionId, 'cancelled');
          break;
        case 'subscr_eot':
          store.updateSubscriptionStatus(subscriptionId, 'expired');
          break;
      }

      res.status(200).send('OK');
    }
  );

  // SMS routes
  router.post('/api/inbound', async (req: Request, res: Response) => {
    const payload = req.body as InboundSMSPayload[];
    if (!Array.isArray(payload)) {
      res.status(400).send('Invalid SMS payload array');
      return;
    }

    console.log('Received payload:\n', JSON.stringify(payload, null, 2));

    for (const sms of payload) {
      const content = (sms.content || '').trim();
      const lower = content.toLowerCase();

      if (lower.startsWith('subscribe ')) {
        const email = content.slice('subscribe'.length).trim();
        try {
          store.linkPhoneToSubscription(sms.source_addr, email);
          store.updateRateLimitForPhone(sms.source_addr, 20);
          const confirmationMsg =
            'Your subscription has been activated. You now have a limit of 20 messages per hour.';
          const encodedParts = splitAndEncodeMessage(confirmationMsg, 500);
          const nowSec = Math.floor(Date.now() / 1000);
          for (let i = 0; i < encodedParts.length; i++) {
            await sendSMS([
              {
                msg: encodedParts[i],
                dest: sms.source_addr,
                id: `${nowSec}_${i}`,
              },
            ]).catch((err) =>
              console.error('Error sending confirmation message:', err)
            );
          }
        } catch (err) {
          console.error('Error linking phone to subscription:', err);
        }
        continue;
      }

      const allowed = store.checkRateLimit(sms.source_addr);
      if (!allowed) {
        if (!sms.source_addr) {
          console.log(
            'Error: source address is empty for rate limit notification'
          );
          continue;
        }
        const rateLimitMsg =
          '!: You have reached the rate limit of 5 messages per hour. Please try again later or subscribe to the service. https://buymeacoffee.com/ooguz';
        await sendSMS([
          {
            msg: rateLimitMsg,
            dest: sms.source_addr,
            id: `${Math.floor(Date.now() / 1000)}_0`,
          },
        ]).catch((err) =>
          console.error('Error sending rate limit notification:', err)
        );
        continue;
      }

      if (isURL(content)) {
        try {
          const markdown = await fetchMarkdown(content);
          await prepareAndSendSMS(markdown, sms.source_addr, true);
        } catch (err) {
          console.error('Error processing URL SMS:', err);
        }
        continue;
      }

      if (lower.startsWith('twitter user ')) {
        const username = content.slice('twitter user'.length).trim();
        try {
          const tweets = await fetchTweets(username, 5);
          await prepareAndSendSMS(tweets, sms.source_addr, true);
        } catch (err) {
          console.error('Error processing Twitter SMS:', err);
        }
        continue;
      }

      if (lower.startsWith('websearch ')) {
        const query = content.slice('websearch'.length).trim();
        try {
          const results = await fetchDuckDuckGoResults(query);
          await prepareAndSendSMS(results, sms.source_addr, true);
        } catch (err) {
          console.error('Error processing websearch SMS:', err);
        }
        continue;
      }

      if (lower.startsWith('wiki ')) {
        const rest = content.slice('wiki '.length);
        const spaceIdx = rest.indexOf(' ');
        if (spaceIdx === -1) continue;
        const langCode = rest.slice(0, spaceIdx).trim();
        const query = rest.slice(spaceIdx + 1).trim();
        try {
          const summary = await fetchWikipediaSummary(query, langCode);
          await prepareAndSendSMS(summary, sms.source_addr, true);
        } catch (err) {
          console.error('Error processing wiki SMS:', err);
        }
        continue;
      }

      if (lower.startsWith('weather ')) {
        const location = content.slice('weather'.length).trim();
        try {
          const forecast = await fetchWeatherForecast(location);
          await prepareAndSendSMS(forecast, sms.source_addr, false);
        } catch (err) {
          console.error('Error processing weather SMS:', err);
        }
      }
    }

    res.sendStatus(204);
  });

  router.post('/api/test', async (req: Request, res: Response) => {
    const env = process.env.APP_ENV || 'prod';
    if (env === 'prod') {
      res
        .status(403)
        .send('Тестовая конечная точка недоступна в производственной среде');
      return;
    }

    const payload = req.body as InboundSMSPayload[];
    if (!Array.isArray(payload)) {
      res.status(400).send('Invalid SMS payload array');
      return;
    }

    const responseMessages: SMSMessage[] = [];
    const nowSec = Math.floor(Date.now() / 1000);

    for (const sms of payload) {
      const content = (sms.content || '').trim();
      const lower = content.toLowerCase();

      if (isURL(content)) {
        try {
          const markdown = await fetchMarkdown(content);
          splitAndEncodeMessage(markdown, 500).forEach((encoded, i) => {
            responseMessages.push({
              msg: encoded,
              dest: sms.source_addr,
              id: `${nowSec}_${i}`,
            });
          });
        } catch (err) {
          console.error('Error fetching markdown:', err);
        }
        continue;
      }

      if (lower.startsWith('twitter user ')) {
        const username = content.slice('twitter user'.length).trim();
        try {
          const tweets = await fetchTweets(username, 5);
          splitAndEncodeMessage(tweets, 500).forEach((encoded, i) => {
            responseMessages.push({
              msg: encoded,
              dest: sms.source_addr,
              id: `${nowSec}_${i}`,
            });
          });
        } catch (err) {
          console.error('Error fetching tweets:', err);
        }
        continue;
      }

      if (lower.startsWith('websearch ')) {
        const query = content.slice('websearch'.length).trim();
        try {
          const results = await fetchDuckDuckGoResults(query);
          splitAndEncodeMessage(results, 500).forEach((encoded, i) => {
            responseMessages.push({
              msg: encoded,
              dest: sms.source_addr,
              id: `${nowSec}_${i}`,
            });
          });
        } catch (err) {
          console.error('Error fetching search results:', err);
        }
        continue;
      }

      if (lower.startsWith('wiki ')) {
        const rest = content.slice('wiki '.length);
        const spaceIdx = rest.indexOf(' ');
        if (spaceIdx === -1) continue;
        const langCode = rest.slice(0, spaceIdx).trim();
        const query = rest.slice(spaceIdx + 1).trim();
        try {
          const summary = await fetchWikipediaSummary(query, langCode);
          splitAndEncodeMessage(summary, 500).forEach((encoded, i) => {
            responseMessages.push({
              msg: encoded,
              dest: sms.source_addr,
              id: `${nowSec}_${i}`,
            });
          });
        } catch (err) {
          console.error('Error fetching Wikipedia summary:', err);
        }
        continue;
      }

      if (lower.startsWith('weather ')) {
        const location = content.slice('weather'.length).trim();
        try {
          const forecast = await fetchWeatherForecast(location);
          responseMessages.push({
            msg: forecast,
            dest: sms.source_addr,
            id: `${nowSec}_0`,
          });
        } catch (err) {
          console.error('Error fetching weather forecast:', err);
        }
      }
    }

    res.json(createSMSRequest(responseMessages));
  });

  router.post('/api/test/subscribe', (req: Request, res: Response) => {
    const env = process.env.APP_ENV || 'prod';
    if (env === 'prod') {
      res
        .status(403)
        .send('Тестовая конечная точка недоступна в производственной среде');
      return;
    }

    const body = (req.body ?? {}) as { email?: string };
    if (!body.email) {
      res.status(400).send('Email is required');
      return;
    }

    store.saveSubscription(
      `test_${Math.floor(Date.now() / 1000)}`,
      body.email,
      'active',
      new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    );

    res.send('Подписка успешно добавлена');
  });

  return router;
}
