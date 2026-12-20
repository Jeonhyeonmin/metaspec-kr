import type { PortalEnv } from './_lib';
import { handleProfileMedia } from './_profile-media';

export function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  return handleProfileMedia(context, {
    table: 'member_profile_images',
    route: '/api/portal/profile-image',
    keyPrefix: 'profile',
    label: '프로필 이미지',
    maxBytes: 2 * 1024 * 1024,
    maxDimension: 2000,
    rateScope: 'profile-image',
  });
}
