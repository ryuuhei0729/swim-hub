import js from "@eslint/js";
import typescriptEslint from "typescript-eslint";

export default [
  js.configs.recommended,
  ...typescriptEslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      "prefer-const": "error",
      "no-var": "error",
      "no-undef": "off",
    },
  },
  {
    ignores: [".turbo/**", ".wrangler/**", "node_modules/**", "dist/**", "*.config.js", "*.config.ts"],
  },
];
