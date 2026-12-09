import { forecast } from '../../../lib/weather';
import { ok, fail } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  try { return ok(await forecast()); } catch (e) { return fail(e); }
}
