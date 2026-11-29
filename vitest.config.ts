import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: "unit",
					include: ["test/unit/**/*.test.ts"],
				},
			},
			{
				test: {
					name: "integration",
					include: ["test/integration/**/*.test.ts"],
					globalSetup: ["test/integration/global-setup.ts"],
					// One worker process: shared Compose WebDAV/Mongo cannot tolerate
					// parallel integration files (duplicate harness dbNames / stray mirror writes).
					fileParallelism: false,
					maxWorkers: 1,
					minWorkers: 1,
					pool: "forks",
					poolOptions: {
						forks: {
							singleFork: true,
						},
					},
					sequence: {
						concurrent: false,
						hooks: "stack",
					},
					testTimeout: 30_000,
				},
			},
		],
	},
});
