// @ts-check
// ESLint 9 flat config. `npm run lint` covers packages/*/src, the code that is
// published; tests and examples are type-checked by the root tsconfig.json.
// .mjs because the root package.json has no "type", so an ES module config in
// a .js file makes Node warn on every run.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
)
