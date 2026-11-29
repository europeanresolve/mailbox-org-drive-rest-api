import { describe, expect, it, vi } from "vitest";
import { SingleFlight } from "../../src/content/single-flight.ts";

describe("SingleFlight", () => {
	it("runs fn once for concurrent callers on the same key", async () => {
		const sf = new SingleFlight<number>();
		const fn = vi.fn(async () => 42);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const run = () =>
			sf.run("k", async () => {
				await gate;
				return fn();
			});
		const p1 = run();
		const p2 = run();
		release();
		const [a, b] = await Promise.all([p1, p2]);
		expect(a).toBe(42);
		expect(b).toBe(42);
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it("runs fn again after the in-flight call settles", async () => {
		const sf = new SingleFlight<number>();
		const fn = vi.fn(async () => 1);
		await sf.run("k", fn);
		await sf.run("k", fn);
		expect(fn).toHaveBeenCalledTimes(2);
	});

	it("shares rejections and allows a fresh run afterward", async () => {
		const sf = new SingleFlight<number>();
		const fail = vi.fn(async () => {
			throw new Error("nope");
		});
		const ok = vi.fn(async () => 7);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const run = () =>
			sf.run("k", async () => {
				await gate;
				return fail();
			});
		const p1 = run();
		const p2 = run();
		release();
		await expect(p1).rejects.toThrow("nope");
		await expect(p2).rejects.toThrow("nope");
		expect(fail).toHaveBeenCalledTimes(1);
		await expect(sf.run("k", ok)).resolves.toBe(7);
		expect(ok).toHaveBeenCalledTimes(1);
	});

	it("does not serialize different keys", async () => {
		const sf = new SingleFlight<number>();
		const fn = vi.fn(async (n: number) => n);
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const p1 = sf.run("a", async () => {
			await gate;
			return fn(1);
		});
		const p2 = sf.run("b", async () => {
			await gate;
			return fn(2);
		});
		release();
		expect(await p1).toBe(1);
		expect(await p2).toBe(2);
		expect(fn).toHaveBeenCalledTimes(2);
	});
});
