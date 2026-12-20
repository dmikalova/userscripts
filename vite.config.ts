import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    // project-standards conformance writes pnpm-workspace.yaml.
    ignorePatterns: ["dist/**", "pnpm-workspace.yaml"],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["dist/**"],
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
