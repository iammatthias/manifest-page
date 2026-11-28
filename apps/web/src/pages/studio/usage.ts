import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { originFor, rpIdFor } from '../../surfaces';
import { recordUsage, type UsageDatabase, type UsageLimiter } from '../../usage/record';

/** Usage counts (DESIGN.md section 30). The Worker lets POST through for this one path, on Studio only. */
export const POST: APIRoute = ({ request, locals }) => {
  const bindings = env as { USAGE?: UsageDatabase; USAGE_LIMIT?: UsageLimiter; USAGE_HASH_KEY?: string };
  return recordUsage(request, {
    db: bindings.USAGE,
    limiter: bindings.USAGE_LIMIT,
    secret: bindings.USAGE_HASH_KEY,
    studioOrigin: originFor('studio', locals.url, locals.profile),
    rpId: rpIdFor(locals.url, locals.profile),
    now: Date.now(),
  });
};
