// Demo mode: sample data used until Clover keys are set. Lives in memory,
// so it resets whenever the server restarts.

const packages = [
  { id: null, name: 'Basic', price: 1500 },
  { id: null, name: 'Deluxe', price: 2200 },
  { id: null, name: 'Super', price: 3000 },
];
const plans = [
  { id: 'demo-basic', name: 'Basic Unlimited', amount: 2999, interval: 'MONTH' },
  { id: 'demo-super', name: 'Super Unlimited', amount: 4999, interval: 'MONTH' },
];

const g = globalThis;
g.__washpass ||= {
  cars: {
    K42LMP: { name: 'Dana R.', status: 'member', plan: 'demo-super', since: '2026-03-02' },
    N19TRV: { name: 'Marco P.', status: 'pastdue', plan: 'demo-basic', since: '2026-05-11' },
    Y77BKD: { name: '', status: 'regular', punches: 10 },
    D88HJK: { name: '', status: 'regular', punches: 6 },
  },
  tickets: [],
  order: 4120,
};
const db = g.__washpass;

function covered(planId) {
  const plan = plans.find((p) => p.id === planId);
  const hit = packages.filter((p) => plan.name.toLowerCase().includes(p.name.toLowerCase()));
  return { plan, covers: (hit[0] || packages[0]).name };
}

export function lookup(plate) {
  const car = db.cars[plate];
  const base = { plate, packages, plans, demo: true };
  if (!car) return { ...base, status: 'new', punches: 0, membership: null, customer: null };
  let membership = null;
  if (car.plan) {
    const { plan, covers } = covered(car.plan);
    membership = { planId: plan.id, planName: plan.name, amount: plan.amount, covers, since: car.since };
  }
  return { ...base, status: car.status, punches: car.punches || 0, membership, customer: { id: plate, name: car.name } };
}

export function createTicket({ plate, packageName }) {
  const info = lookup(plate);
  const pkg = packages.find((p) => p.name === packageName) || packages[0];
  let credit = 0;
  let tag = 'PAIDWASH';
  if (info.status === 'member') {
    credit = Math.min(pkg.price, packages.find((p) => p.name === info.membership.covers).price);
    tag = 'MEMBER';
  } else if (info.punches >= 10) {
    credit = pkg.price;
    tag = 'FREEWASH';
  }
  const car = (db.cars[plate] ||= { name: '', status: 'regular', punches: 0 });
  if (tag === 'PAIDWASH') car.punches = (car.punches || 0) + 1;
  if (tag === 'FREEWASH') car.punches = 0;
  db.order += 1;
  const t = { id: `demo-${db.order}`, plate, total: pkg.price - credit, tag, paid: false, time: Date.now() };
  db.tickets.unshift(t);
  return { orderId: t.id, plate, package: pkg.name, due: t.total, tag, printed: false, printError: 'Demo mode: no printer' };
}

export const recentTickets = () => db.tickets.slice(0, 20);
export const getPlans = () => plans;

export function join({ plate, planId, name }) {
  const plan = plans.find((p) => p.id === planId) || plans[0];
  db.cars[plate] = { name: name || 'Member', status: 'member', plan: plan.id, since: new Date().toISOString().slice(0, 10) };
  return { ok: true, plate, plan: plan.name, amount: plan.amount, demo: true };
}
