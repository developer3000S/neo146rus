export interface SMSMessage {
  msg: string;
  dest: string;
  id: string;
}

export interface SMSRequestPayload {
  username: string;
  password: string;
  source_addr: string;
  valid_for: string;
  send_at?: string;
  custom_id?: string;
  datacoding: string;
  messages: SMSMessage[];
}

export async function sendViaVerimor(messages: SMSMessage[]): Promise<void> {
  const username = process.env.SMS_USERNAME || '';
  const password = process.env.SMS_PASSWORD || '';
  const sourceAddr = process.env.SMS_SOURCE_ADDR || '';

  if (!username || !password || !sourceAddr) {
    throw new Error(
      'missing required SMS credentials (SMS_USERNAME, SMS_PASSWORD, or SMS_SOURCE_ADDR)'
    );
  }

  if (messages.length === 0) {
    throw new Error('no messages to send');
  }

  for (const msg of messages) {
    if (!msg.dest) {
      throw new Error('destination address cannot be empty');
    }
  }

  let datacoding = '0';
  if (messages[0].msg && messages[0].msg[0] !== 'G') {
    datacoding = '2';
  }

  const smsRequest: SMSRequestPayload = {
    username,
    password,
    source_addr: sourceAddr,
    valid_for: '48:00',
    datacoding,
    messages,
  };

  const jsonData = JSON.stringify(smsRequest);
  console.log(`Sending SMS payload:\n${jsonData}`);

  const resp = await fetch('https://sms.verimor.com.tr/v2/send.json', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: jsonData,
    signal: AbortSignal.timeout(10000),
  });

  const body = await resp.text();
  console.log(`SMS API Response (Status: ${resp.status}):\n${body}`);

  if (!resp.ok) {
    throw new Error(`SMS API error: ${body}`);
  }
}
