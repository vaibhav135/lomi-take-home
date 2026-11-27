import { defineConfig } from "vitest/config";

// All test files share one real database: run them one at a time.
export default defineConfig({ test: { fileParallelism: false } });
