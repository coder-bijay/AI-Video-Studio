import tseslint from 'typescript-eslint';
import node from './node.js';

/** NestJS: decorated classes with constructor injection need value imports and empty module classes. */
export default tseslint.config(...node, {
  rules: {
    '@typescript-eslint/no-extraneous-class': 'off',
    '@typescript-eslint/consistent-type-imports': 'off',
    // Nest option bags are typed as classes but are passed as plain objects by design.
    '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
  },
});
