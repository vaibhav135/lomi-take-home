import { defineConfig } from "vitest/config";

// Tests share one real Postgres + Redis: run files one at a time.
export default defineConfig({
	test: { fileParallelism: false, testTimeout: 20_000 },
});
