import crypto from 'node:crypto';

export function verifyBuyMeACoffeeWebhook(
  rawBody: Buffer,
  signature: string | undefined
): void {
  const secret = process.env.BUYMEACOFFEE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('BUYMEACOFFEE_WEBHOOK_SECRET environment variable not set');
  }

  if (!signature) {
    throw new Error('invalid BuyMeACoffee webhook signature');
  }

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSignature, 'utf8');

  if (
    sigBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expBuf)
  ) {
    throw new Error('invalid BuyMeACoffee webhook signature');
  }
}

export function parsePayPalDate(dateStr: string | undefined): Date {
  if (!dateStr) {
    return new Date(0);
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

export async function verifyPayPalIPN(rawBody: Buffer): Promise<void> {
  const url = 'https://ipnpb.paypal.com/cgi-bin/webscr?cmd=_notify-validate';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new Uint8Array(rawBody),
    signal: AbortSignal.timeout(10000),
  });

  const text = await response.text();
  if (text.trim() !== 'VERIFIED') {
    throw new Error('IPN not verified by PayPal');
  }
}
