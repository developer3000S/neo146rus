import {
  sendViaVerimor,
  type SMSMessage,
  type SMSRequestPayload,
} from '../providers/verimor.js';
import { splitAndEncodeMessage } from '../utils/message.js';

export interface InboundSMSPayload {
  message_id?: number;
  type?: string;
  created_at?: string;
  network?: string;
  source_addr: string;
  destination_addr?: string;
  keyword?: string;
  content: string;
  received_at?: string;
}

export async function sendSMS(messages: SMSMessage[]): Promise<void> {
  const providerName = process.env.SMS_PROVIDER || 'Verimor';
  if (providerName !== 'Verimor') {
    throw new Error(`provider ${providerName} not found`);
  }
  await sendViaVerimor(messages);
}

export async function prepareAndSendSMS(
  content: string,
  destinationAddr: string,
  encode: boolean
): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  const smsMessages: SMSMessage[] = [];

  if (encode) {
    const encodedParts = splitAndEncodeMessage(content, 500);
    encodedParts.forEach((encoded, i) => {
      smsMessages.push({
        msg: encoded,
        dest: destinationAddr,
        id: `${nowSec}_${i}`,
      });
    });
  } else {
    smsMessages.push({
      msg: content,
      dest: destinationAddr,
      id: `${nowSec}_0`,
    });
  }

  await sendSMS(smsMessages);
}

export function createSMSRequest(messages: SMSMessage[]): SMSRequestPayload {
  return {
    username: process.env.SMS_USERNAME || '',
    password: process.env.SMS_PASSWORD || '',
    source_addr: process.env.SMS_SOURCE_ADDR || '',
    valid_for: '48:00',
    datacoding: '0',
    messages,
  };
}
