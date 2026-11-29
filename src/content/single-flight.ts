export class SingleFlight<T> {
	readonly #inflight = new Map<string, Promise<T>>();

	run(key: string, fn: () => Promise<T>): Promise<T> {
		const existing = this.#inflight.get(key);
		if (existing !== undefined) return existing;
		const promise = Promise.resolve()
			.then(fn)
			.finally(() => {
				this.#inflight.delete(key);
			});
		this.#inflight.set(key, promise);
		return promise;
	}
}

// shortcut: in-process only, one refresh per instance; upgrade to a MirrorLease-style Mongo lease if replicas duplicate refreshes
