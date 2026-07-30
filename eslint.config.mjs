import js from '@eslint/js';
import globals from 'globals';

export default [
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
        rules: {
            'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
        },
    },
    {
        // Código que roda dentro da página, não no Node.
        files: ['src/optimizations/*.js'],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser },
        },
    },
];
