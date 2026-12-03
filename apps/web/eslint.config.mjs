import base from '@avs/eslint-config';
export default [...base, { ignores: ['.next/**', 'next-env.d.ts'] }, { files: ['*.mjs'], languageOptions: { globals: { process: 'readonly' } } }];
