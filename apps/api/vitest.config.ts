import { defineConfig } from "vitest/config";

// Tests share one real Postgres: run files one at a time.
export default defineConfig({ test: { fileParallelism: false } });
