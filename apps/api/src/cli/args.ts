/**
 * Command-line arguments for the CLIs. `pnpm --filter @uvs/api <script> -- --email ...` passes the
 * `--` through to node, and `parseArgs` would treat everything after it as positionals, so a
 * leading `--` is dropped.
 */
export function cliArgs(argv: string[] = process.argv.slice(2)): string[] {
  return argv[0] === '--' ? argv.slice(1) : argv;
}
