import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Subagent worktrees live in .claude/worktrees; never run their copies here.
    exclude: ["**/node_modules/**", ".claude/**"],
  },
});
