import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/.next/**', '**/dist/**', '**/out/**', '**/cache/**', '**/next-env.d.ts', '**/playwright-report/**', '**/test-results/**', '.gridlock/**'] },
  { files: ['**/*.js', '**/*.mjs'], ...js.configs.recommended },
  ...tseslint.configs.recommended,
];
