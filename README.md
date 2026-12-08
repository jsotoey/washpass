# WashPass

Plate lookup, memberships and tickets for a car wash running on Clover. Built by Fixro.

- **Greeter iPad** (`/`): type a plate, see Active member / Past due / Not a member, pick a package, tap **Start ticket**. The ticket opens as an order in Clover titled with the plate and prints on the Mini.
- **Join** (QR on the iPad → `/join` on the customer's phone): customer picks a plan, enters their card in Clover's secure fields, and pays the first month. The card is saved in Clover and the monthly subscription starts next month. The iPad flips to "They're in" on its own.
- **Cashier**: Sandra opens the order by plate in Clover's Orders app, adds extras, takes tap or Apple Pay as usual.
- **Setup** (`/setup`): shows which keys are set, whether Clover answers, your device ids, packages and plans.

Card numbers never touch this app. It only sees Clover card tokens and customer ids.

## How data is stored (all in Clover)

| Thing | Where |
| --- | --- |
| Plate | Clover customer last name (e.g. `Dana K42LMP`) and order title |
| Wash packages | Inventory items in the category `Wash Packages` (falls back to Basic/Deluxe/Super) |
| Membership plans | Clover Recurring Payments plans. A plan named "Super Unlimited" covers the "Super" package |
| Tickets | Orders with note `WASHPASS|MEMBER|K42LMP` (or `PAIDWASH`, `FREEWASH`) |
| Loyalty | Count of paid `PAIDWASH` orders for the plate; 11th wash free |

## Run locally

```
npm install
cp .env.example .env.local   # leave blank for demo mode
npm run dev
```

## Deploy on Vercel

1. Import this repo in Vercel (Framework: Next.js, no other settings).
2. Add the environment variables from `.env.example` in Project → Settings → Environment Variables.
3. Redeploy. Open `/setup` to check everything is green.

## Known v1 limits

- Past due = active subscription with no membership payment in the last 35 days (new members count as current for 35 days). Tighten once we see what Clover's renewal charges look like on real accounts.
- Lookup by plate uses an exact last-name match.
- Apple Pay on the sign-up page is not wired yet (needs Apple domain verification through Clover).
