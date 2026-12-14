import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "plugin/server/",
      "mod/",
      "tools/ticket-sync/",
      "tools/notes/",
      "kit/",
      ".claude/",
      ".orchestrator/",
    ],
  },
  eslint.configs.recommended,
  {
    files: ["ts/**/*.ts", "tools/gen/**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/explicit-function-return-type": "error",
      "@typescript-eslint/no-unused-vars": "error",
      "prefer-const": "error",
    },
  },
);
