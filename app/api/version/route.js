export const dynamic = 'force-dynamic';

// Which build is live. The greeter compares this to the build it loaded and
// reloads itself when idle, so an iPad left open all day never runs old code.
export async function GET() {
  return Response.json({ v: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev' });
}
