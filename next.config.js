/** @type {import('next').NextConfig} */
const sha = (process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7);
const built = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
module.exports = { reactStrictMode: true, env: { NEXT_PUBLIC_BUILD: sha, NEXT_PUBLIC_BUILT: built } };
