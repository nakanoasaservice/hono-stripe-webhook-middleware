import { Hono } from "hono";
import Stripe from "stripe";
import { describe, expect, it, vi } from "vite-plus/test";

import { type StripeWebhookVariables, stripeWebhookMiddleware } from "../src";

const EVENT_PAYLOAD = {
	id: "evt_test_webhook",
	object: "event",
};
const EVENT_PAYLOAD_STRING = JSON.stringify(EVENT_PAYLOAD, null, 2);
const EVENT_PAYLOAD_BYTES = new TextEncoder().encode(EVENT_PAYLOAD_STRING);
const SECRET = "whsec_test";

describe("stripeWebhookMiddleware", () => {
	it("should raise when the webhook secret is missing", async () => {
		const message = /Invalid webhook secret/;
		expect(() => stripeWebhookMiddleware("")).toThrow(message);
		expect(() => stripeWebhookMiddleware(null as unknown as string)).toThrow(message);
		expect(() => stripeWebhookMiddleware(undefined as unknown as string)).toThrow(message);
	});

	it("should raise when the webhook secret is invalid", async () => {
		expect(() => stripeWebhookMiddleware("invalid")).toThrow(/Invalid webhook secret/);
	});

	it("should return function when the webhook secret is valid", async () => {
		const middleware = stripeWebhookMiddleware(SECRET);
		expect(middleware).toBeInstanceOf(Function);
	});

	it("should 400 when the webhook signature is missing", async () => {
		const mockFn = vi.fn();

		const app = new Hono().post("/", stripeWebhookMiddleware(SECRET), (c) => {
			mockFn(c);
			return c.body(null, 200);
		});

		const response = await app.request("/", {
			method: "POST",
			body: EVENT_PAYLOAD_BYTES,
		});
		expect(response.status).toBe(400);
		expect(mockFn).not.toHaveBeenCalled();
	});

	it("should 400 when the webhook signature is invalid", async () => {
		const header = await Stripe.webhooks.generateTestHeaderStringAsync({
			payload: EVENT_PAYLOAD_STRING,
			secret: SECRET,
			signature: "bad_signature",
		});

		const mockFn = vi.fn();
		const app = new Hono().post("/", stripeWebhookMiddleware(SECRET), (c) => {
			mockFn(c);
			return c.body(null, 200);
		});

		const response = await app.request("/", {
			method: "POST",
			headers: {
				"stripe-signature": header,
			},
			body: EVENT_PAYLOAD_BYTES,
		});
		expect(response.status).toBe(400);
		expect(await response.text()).toBe("Stripe webhook signature verification failed");
		expect(mockFn).not.toHaveBeenCalled();
	});

	it("should 400 with a distinct message when a signed payload is not a snapshot event", async () => {
		const payloads = [
			// A thin event notification, which `constructEventAsync` refuses to construct.
			JSON.stringify({ id: "evt_test_thin", object: "v2.core.event" }),
			// A body that is not JSON.
			"not json",
		];

		for (const payload of payloads) {
			const header = await Stripe.webhooks.generateTestHeaderStringAsync({
				payload,
				secret: SECRET,
			});

			const mockFn = vi.fn();
			const app = new Hono().post("/", stripeWebhookMiddleware(SECRET), (c) => {
				mockFn(c);
				return c.body(null, 200);
			});

			const response = await app.request("/", {
				method: "POST",
				headers: {
					"stripe-signature": header,
				},
				body: payload,
			});
			expect(response.status).toBe(400);
			expect(await response.text()).toBe("Stripe webhook event could not be constructed");
			expect(mockFn).not.toHaveBeenCalled();
		}
	});

	it("should 200 when the webhook signature is valid", async () => {
		const header = await Stripe.webhooks.generateTestHeaderStringAsync({
			payload: EVENT_PAYLOAD_STRING,
			secret: SECRET,
		});

		const app = new Hono().post("/", stripeWebhookMiddleware(SECRET), (c) => c.body(null, 200));

		const response = await app.request("/", {
			method: "POST",
			headers: {
				"stripe-signature": header,
			},
			body: EVENT_PAYLOAD_BYTES,
		});

		expect(response.status).toBe(200);
	});

	it("should set the event in the context", async () => {
		const header = await Stripe.webhooks.generateTestHeaderStringAsync({
			payload: EVENT_PAYLOAD_STRING,
			secret: SECRET,
		});

		const app = new Hono<{ Variables: StripeWebhookVariables }>().post(
			"/",
			stripeWebhookMiddleware(SECRET),
			(c) => {
				const event = c.get("event");
				expect(event).toBeDefined();
				expect(event).toEqual(EVENT_PAYLOAD);
				return c.body(null, 200);
			},
		);

		await app.request("/", {
			method: "POST",
			headers: {
				"stripe-signature": header,
			},
			body: EVENT_PAYLOAD_BYTES,
		});
	});
});
