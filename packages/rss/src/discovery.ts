/**
 * Feed discovery for a publisher's own site: the attributes of `<link rel="alternate">` that
 * point feed readers at the exported file the publisher hosts. Nothing here fetches or sends
 * anything. manifest.page serves no feed address (MP2-089).
 */
import { RSS_MEDIA_TYPE } from './feed';

/** The attributes to set on `<link rel="alternate">` for a hosted feed file, with setAttribute. */
export const alternateLinkAttributes = (feedUrl: string, title: string) => ({
  rel: 'alternate',
  type: RSS_MEDIA_TYPE,
  title,
  href: feedUrl,
});
