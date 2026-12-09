# Wooden Craft Store API

Express/Mongoose API for the Wooden Craft storefront. It serves product discovery, authentication, administration, inventory-aware orders, and Stripe-hosted test checkout.

## Repository layout

The API and React UI are **separate Git repositories**, not a monorepo or submodule:

- Backend: [wooden-craft-backend](https://github.com/ahmedmustafa0384/wooden-craft-backend)
- Frontend: [store](https://github.com/ahmedmustafa0384/store)

Cloning the frontend repository alone does not include this API. Clone both repositories side-by-side and configure the frontend API URL.

## Requirements and local setup

- Node.js 20 or newer
- MongoDB running as a replica set (MongoDB Atlas qualifies). Cancellation, refunds, and inventory release use transactions to keep order and stock changes atomic.
- Cloudinary account for product image uploads
- Stripe account and test-mode keys for Checkout

```bash
git clone https://github.com/ahmedmustafa0384/wooden-craft-backend.git
cd wooden-craft-backend
npm ci
```

Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell) and fill in local MongoDB, JWT, and Cloudinary values. The MongoDB variable is case-sensitive: the server reads `mongoURI`.

```bash
npm run dev
# production-style start
npm start
```

The server defaults to `http://localhost:3000` and waits for MongoDB before listening. `FRONTEND_URL` is used for CORS and Stripe return URLs; it accepts a comma-separated origin list for CORS, while Checkout redirects to the first URL.

## Stripe sandbox

Set `STRIPE_SECRET_KEY` to an `sk_test_...` key, `STRIPE_WEBHOOK_SECRET` to the `whsec_...` signing secret, and `STRIPE_CURRENCY` (defaults to `egp`). Live Stripe keys are intentionally rejected. This uses Stripe-hosted Checkout, so card details do not pass through this API and the frontend does not require a publishable key.

For local webhook forwarding, configure Stripe to send these events to `POST /webhooks/stripe`:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`

The webhook route uses the raw request body and verifies `Stripe-Signature`. Order payment state is updated from signed events, not from the browser redirect. Stripe event IDs are stored uniquely, and order state updates are conditional so redelivery is safe.

## API endpoints

All paths are relative to the API origin. Protected routes use `Authorization: Bearer <JWT>`; `Admin` routes require the admin role. Errors use `{ "message", "code", "details?" }`.

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| `POST` | `/users/register` | Public | Register a user |
| `POST` | `/users/login` | Public | Obtain a JWT |
| `GET` | `/users` | Admin | List users (without password hashes) |
| `GET`, `PUT`, `DELETE` | `/users/:id` | Owner or Admin | Read, update, or delete an account |
| `PUT` | `/users/:id/password` | Owner or Admin | Change password (owner supplies current password) |
| `GET` | `/products?page=1&limit=12` | Public | Paginated catalog; supports `search`, `category`, `sort` |
| `GET` | `/products/:id` | Public | Product details |
| `POST`, `PUT`, `DELETE` | `/products` or `/products/:id` | Admin | Manage products and images |
| `PATCH` | `/products/:id/rating` | Authenticated | Submit a half-star rating |
| `GET` | `/categories` | Public | List categories |
| `POST`, `PUT`, `DELETE` | `/categories` or `/categories/:id` | Admin | Manage categories |
| `POST` | `/orders` | Authenticated | Create inventory-reserved order and get `checkoutUrl` |
| `POST` | `/orders/:id/cancel` | Owner or Admin | Cancel a pending order or refund a paid, unprocessed order |
| `GET` | `/orders/:id/payment-status` | Owner or Admin | Read payment/confirmation state |
| `POST` | `/orders/:id/checkout-session` | Owner or Admin | Resume an open session or retry failed/expired payment |
| `GET` | `/orders/user/:userId` | Owner or Admin | Read a user's order history |
| `GET`, `PUT` | `/orders`, `/orders/:id/status` | Admin | List orders and update fulfillment status |
| `GET` | `/orders/dashboard` | Admin | Dashboard counts |
| `POST` | `/webhooks/stripe` | Stripe signature | Process Checkout events (no JWT) |

Order totals and Stripe line items are derived from product records and stored order snapshots. Product stock is reserved with conditional atomic updates. The admin revenue aggregate counts paid orders only.

Order states are recorded in `statusHistory`. The fulfillment flow is `pending -> paid -> processing -> shipped -> delivered`; cancellation/refund transitions are restricted by payment and fulfillment state. A background cleanup runs every 15 minutes and expires unpaid reservations older than 30 minutes. Run the example local MongoDB URI against a replica set (for example, initialize a local `rs0`) before exercising cancellation, refunds, or scheduled inventory release.

Pending orders reserve stock. Cancelling an unpaid order expires its Checkout Session and releases the reservation. Cancelling a paid order before processing issues an idempotent Stripe refund and releases stock in the same MongoDB transaction. Expired sessions are marked cancelled and stock is returned once using the `inventoryReleased` flag.

## Architecture and security

```text
router/       Express route and middleware composition
controller/   Thin HTTP request/response adapters
services/     Order lifecycle, inventory, and Stripe business logic
jobs/         Scheduled pending-order cleanup
module/       Mongoose schemas (including order snapshots and Stripe events)
middleware/   JWT authorization, input validation, uploads, and error handling
db/           MongoDB and Cloudinary configuration
```

Security controls include owner/admin authorization, server-side validation, centralized non-stack error responses, Helmet, restricted CORS, authentication rate limits, upload MIME/size limits, test-key-only Stripe configuration, signature-verified webhooks, and unique event IDs for webhook idempotency.

## Tests

```bash
npm test
```

The Jest/Supertest suite covers Express authorization, server-side pricing, stock validation, lifecycle transitions, cancellation, and refund idempotency using mocked Mongoose models and a transaction-session stub; it does not require a live MongoDB, Cloudinary, or Stripe account. Transaction-backed cancel/refund/cleanup flows require MongoDB replica-set support. A real sandbox payment and database integration should also be checked in the deployment environment.
