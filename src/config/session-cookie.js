export function sessionCookieOptions(env) {
  const sameSite = (env.SESSION_SAME_SITE ?? 'lax').trim().toLowerCase();
  if (!['lax', 'none'].includes(sameSite)) {
    throw new Error('SESSION_SAME_SITE must be lax or none.');
  }
  const crossSite = sameSite === 'none';
  return {
    httpOnly: true,
    sameSite,
    secure: crossSite || env.NODE_ENV === 'production' || env.SESSION_SECURE === 'true',
    partitioned: crossSite,
    path: '/api',
  };
}
