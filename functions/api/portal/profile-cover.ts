import type { PortalEnv } from './_lib';
import { handleProfileMedia } from './_profile-media';

export function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  return handleProfileMedia(context, {
    table: 'member_profile_covers',
    route: '/api/portal/profile-cover',
    keyPrefix: 'profile-cover',
    label: '배너 이미지',
    maxBytes: 5 * 1024 * 1024,
    maxDimension: 4000,
    rateScope: 'profile-cover',
  });
}
