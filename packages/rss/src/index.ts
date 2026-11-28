/** @manifest/rss: an RSS 2.0 snapshot of one verified version 2 link or file, and its export. Pure: no DOM, no network, no store. */
export {
  buildFeed,
  feedFromLink,
  MANIFEST_NAMESPACE,
  RSS_MEDIA_TYPE,
  type BuildOptions,
  type Feed,
  type FeedFailure,
  type FeedFailureCode,
  type FeedOptions,
  type FeedResult,
  type Omission,
  type OmissionReason,
} from './feed';
export { exportFeed, feedFileName, type FeedFile } from './export';
export { alternateLinkAttributes } from './discovery';
export { EXCERPT_CODE_POINTS } from './excerpt';
