export function isURL(text: string): boolean {
  return /https?:\/\/[\w\-\.]+[\w\-\/]*/.test(text);
}

export function splitMessage(message: string, maxLength: number): string[] {
  if (!message) {
    return [];
  }

  const runes = Array.from(message);
  if (runes.length <= maxLength) {
    return [message];
  }

  const parts: string[] = [];
  for (let i = 0; i < runes.length; i += maxLength) {
    parts.push(runes.slice(i, i + maxLength).join(''));
  }

  return parts;
}

export function splitAndEncodeMessage(
  message: string,
  maxLength: number
): string[] {
  if (!message) {
    return [];
  }

  const parts = splitMessage(message, maxLength);
  return parts.map((part, index) => {
    const encoded = Buffer.from(part, 'utf8').toString('base64');
    return `GW${index + 1}|${encoded}`;
  });
}
