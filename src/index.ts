import { HTTPException } from "hono/http-exception";
import type { MiddlewareHandler } from "hono/types";
import Stripe from "stripe";

/**
 * Variables set by the Stripe webhook middleware, accessible via `c.get("event")`.
 *
 * @example
 * ```ts
 * import { Hono } from "hono";
 * import { type StripeWebhookVariables } from "@nakanoaas/hono-stripe-webhook-middleware";
 *
 * const app = new Hono<{ Variables: StripeWebhookVariables }>();
 * ```
 */
export type StripeWebhookVariables = {
	/** The verified Stripe event parsed from the incoming webhook request. */
	event: Stripe.Event;
};

/**
 * Hono middleware that verifies incoming Stripe webhook signatures and
 * makes the parsed event available via `c.get("event")`.
 *
 * @param args - The webhook secret (starting with `whsec_`), optionally
 *   followed by `tolerance`, `cryptoProvider` and `receivedAt`. These are the
 *   trailing parameters of `Stripe.webhooks.constructEventAsync` and are
 *   forwarded to it as-is.
 * @returns A Hono middleware handler.
 *
 * @throws {Error} If the webhook secret does not match the expected `whsec_` format.
 * @throws {HTTPException} `400` if the `stripe-signature` header is missing, signature verification fails,
 *   or the payload cannot be turned into a snapshot event (e.g. a thin event notification).
 *
 * @example
 * ```ts
 * import { Hono } from "hono";
 * import { env } from "cloudflare:workers";
 * import { stripeWebhookMiddleware, type StripeWebhookVariables } from "@nakanoaas/hono-stripe-webhook-middleware";
 *
 * const app = new Hono<{ Variables: StripeWebhookVariables }>();
 *
 * app.post("/webhook", stripeWebhookMiddleware(env.STRIPE_WEBHOOK_SECRET), (c) => {
 *   const event = c.get("event");
 *   // handle event
 *   return c.json({ received: true });
 * });
 * ```
 */
export function stripeWebhookMiddleware(
	...args: Parameters<typeof Stripe.webhooks.constructEventAsync> extends [
		unknown,
		unknown,
		...infer Rest,
	]
		? Rest
		: never
): MiddlewareHandler {
	if (!/^whsec_[a-zA-Z0-9]+$/.test(args[0])) {
		throw new Error("Invalid webhook secret");
	}

	return async (c, next) => {
		const signature = c.req.header("stripe-signature");
		if (!signature) {
			throw new HTTPException(400, {
				message: "Missing stripe-signature header",
			});
		}

		const body = await c.req.text();

		try {
			const event = await Stripe.webhooks.constructEventAsync(body, signature, ...args);

			c.set("event", event);
		} catch (cause) {
			// Anything other than a signature error means Stripe could not turn the
			// payload into a snapshot event, e.g. because it is a thin event
			// notification or not JSON at all.
			throw new HTTPException(400, {
				message:
					cause instanceof Stripe.errors.StripeSignatureVerificationError
						? "Stripe webhook signature verification failed"
						: "Stripe webhook event could not be constructed",
				cause,
			});
		}

		await next();
	};
}
