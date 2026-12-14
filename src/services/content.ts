import * as cheerio from 'cheerio';

const REQUEST_TIMEOUT_MS = 10000;

export async function fetchMarkdown(targetUrl: string): Promise<string> {
  const resp = await fetch(
    `https://urltomarkdown.herokuapp.com/?clean=true&url=${encodeURIComponent(targetUrl)}`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
  );
  if (!resp.ok) {
    throw new Error(`urltomarkdown returned status ${resp.status}`);
  }
  return await resp.text();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export async function fetchTweets(
  username: string,
  count: number
): Promise<string> {
  const nitterURL = `https://nitter.app.ooguz.dev/${encodeURIComponent(username)}/rss`;
  const resp = await fetch(nitterURL, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new Error(`nitter returned status ${resp.status}`);
  }

  const rss = await resp.text();
  const $ = cheerio.load(rss, { xmlMode: true });
  const items = $('channel > item');

  if (items.length === 0) {
    throw new Error('no tweets found');
  }

  const tweets: string[] = [];
  items.each((_, el) => {
    if (tweets.length >= count) {
      return false;
    }
    const rawTitle = $(el).find('title').first().text();
    const title = decodeHtmlEntities(rawTitle);

    if (title.startsWith('RT by @') || title.trim() === '') {
      return;
    }

    tweets.push(`- ${title}`);
  });

  if (tweets.length === 0) {
    throw new Error('no tweets found');
  }

  return tweets.join('\n');
}

function extractLinksFromHTML(html: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();

  const re1 = /href=["'](https?:\/\/[^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = re1.exec(html)) !== null) {
    const url = match[1];
    if (!url.includes('duckduckgo.com') && !seen.has(url)) {
      seen.add(url);
      links.push(url);
    }
  }

  const re2 = /(https?:\/\/[^\s"'<>]+)/g;
  while ((match = re2.exec(html)) !== null) {
    const url = match[1];
    if (!url.includes('duckduckgo.com') && !seen.has(url)) {
      seen.add(url);
      links.push(url);
    }
  }

  return links;
}

export async function fetchDuckDuckGoResults(query: string): Promise<string> {
  const formData = new URLSearchParams();
  formData.set('q', query);
  formData.set('kl', 'tr-tr');

  const resp = await fetch('https://lite.duckduckgo.com/lite/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formData.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    throw new Error(`DuckDuckGo returned status ${resp.status}`);
  }

  const htmlContent = await resp.text();
  const results: string[] = [];

  try {
    const $ = cheerio.load(htmlContent);
    $('a').each((_, el) => {
      const href = $(el).attr('href');
      const title = $(el).text().trim();
      if (
        href &&
        !href.includes('duckduckgo.com') &&
        href.startsWith('http') &&
        title.length > 5 &&
        title.toLowerCase() !== 'next' &&
        title.toLowerCase() !== 'previous'
      ) {
        results.push(`# ${title}\n${href}`);
      }
    });
  } catch {
    // Fall back to regex extraction
  }

  if (results.length === 0) {
    const links = extractLinksFromHTML(htmlContent);
    for (const link of links) {
      if (!link.includes('duckduckgo.com')) {
        results.push(`# Search Result\n${link}`);
      }
    }
  }

  if (results.length === 0) {
    return 'No search results found. Please try a different query.';
  }

  return results.slice(0, 5).join('\n\n');
}

export async function fetchWikipediaSummary(
  query: string,
  langCode: string
): Promise<string> {
  if (langCode.length !== 2) {
    throw new Error(
      `invalid language code: ${langCode} (should be 2 characters)`
    );
  }

  const chars = Array.from(query);
  const capitalizedQuery =
    chars.length > 0 ? chars[0].toUpperCase() + chars.slice(1).join('') : query;

  let apiURL = `https://${encodeURIComponent(langCode)}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(capitalizedQuery)}`;
  let resp = await fetch(apiURL, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (resp.status === 404 && capitalizedQuery !== query) {
    apiURL = `https://${encodeURIComponent(langCode)}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query)}`;
    resp = await fetch(apiURL, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  if (resp.status === 404) {
    throw new Error(
      `wikipedia article not found for '${query}' in language '${langCode}'`
    );
  }

  if (!resp.ok) {
    throw new Error(`wikipedia API returned status: ${resp.status}`);
  }

  const result = (await resp.json()) as Record<string, unknown>;
  const title =
    typeof result.title === 'string' && result.title ? result.title : query;
  let extract = typeof result.extract === 'string' ? result.extract : '';

  if (!extract) {
    const description =
      typeof result.description === 'string' ? result.description : '';
    if (description) {
      extract = description;
    } else {
      throw new Error(`no content found for '${query}'`);
    }
  }

  return `# ${title}\n\n${extract}`;
}

export async function fetchWeatherForecast(location: string): Promise<string> {
  const format = encodeURIComponent('%l:\n%c%t\n%w %h - %m\nsr %S\nss %s\n');
  const wttrURL = `https://wttr.in/${encodeURIComponent(location.trim())}?format=${format}`;

  const resp = await fetch(wttrURL, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new Error(`weather service returned status: ${resp.status}`);
  }

  return await resp.text();
}
