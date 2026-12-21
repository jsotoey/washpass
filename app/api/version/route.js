import { demoOn } from '../../../lib/clover';

export const dynamic = 'force-dynamic';

// Which build is live. The greeter compares this to the build it loaded and
// reloads itself when idle, so an iPad left open all day never runs old code.
// demo: the test account, where demo sign-ups and demo members are allowed.
export async function GET() {
  let demo = false;
  try { demo = demoOn(); } catch {}
  return Response.json({ v: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev', demo });
}
