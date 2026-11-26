export class UsageError extends Error {}

export function print(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

export function runCommand(command: (args: string[]) => void, describeError?: (error: unknown) => string | undefined): void {
  try {
    command(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof UsageError ? error.message : describeError?.(error)
      ?? (error instanceof Error && error.message === 'Unsupported future database schema version'
        ? error.message : 'Command failed. Check the seed input and local database.');
    process.stderr.write(message + '\n');
    process.exitCode = error instanceof UsageError ? 2 : 1;
  }
}
