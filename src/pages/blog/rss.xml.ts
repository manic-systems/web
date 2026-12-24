import { getPosts } from '@/data/posts';

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function GET() {
  const posts = await getPosts();
  const home = 'https://manic.systems/blog/';
  const items = posts.map(({ id, data }) => {
    const link = `${home}${encodeURIComponent(id)}/`;
    return `<item>
      <title>${escapeXml(data.title)}</title>
      <link>${link}</link>
      <guid>${link}</guid>
      <pubDate>${new Date(data.date).toUTCString()}</pubDate>
      <description>${escapeXml(data.description)}</description>
    </item>`;
  });

  const feed = `<rss version="2.0">
    <channel>
      <title>manic.systems blog</title>
      <link>${home}</link>
      <description>Field notes from manic.systems</description>
      ${items.join('\n')}
    </channel>
  </rss>`;

  return new Response(feed, {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' },
  });
}
