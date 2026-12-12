import { describe, expect, it } from 'vitest';
import { cliArgs } from './args.js';

describe('cliArgs', () => {
  it('drops the leading -- that pnpm passes through', () => {
    expect(cliArgs(['--', '--email', 'a@b.co'])).toEqual(['--email', 'a@b.co']);
  });
  it('leaves other arguments alone', () => {
    expect(cliArgs(['--email', 'a@b.co', '--', 'x'])).toEqual(['--email', 'a@b.co', '--', 'x']);
  });
});
