import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Matches tsconfig.webview.json's "jsx": "react-jsx" - a webview .tsx file
  // imported by a test never wraps itself in a react/jsx-runtime import, so
  // under the classic transform every JSX expression throws "React is not
  // defined". Under `oxc` since Vite 8, which ignores the old `esbuild` key;
  // automatic is its default, written out so this does not depend on that.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
