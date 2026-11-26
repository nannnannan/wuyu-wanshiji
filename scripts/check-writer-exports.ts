import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

// dependency-cruiser sees a forwarding export from a source file, but TypeScript also
// lets you import a writer and then export it as a local name. Inspect that binding.
function isWriter(symbol: ts.Symbol, file: string): boolean {
  const path = file.replaceAll('\\', '/');
  return /\/apps\/server\/src\/domain\/state\/write(?:\/|\.[cm]?[jt]s$)/u.test(path)
    || /\/apps\/server\/src\/infra\/db\/index\.ts$/u.test(path)
    || (symbol.getName() === 'openWritableDb' && path.endsWith('/apps/server/src/infra/db/node-sqlite.ts'));
}

function findLeaks(root: string): string[] {
  const entry = join(root, 'apps/server/src/engine/ledger-writer.ts');
  if (!existsSync(entry)) return [];
  const config = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
  const options = ts.parseJsonConfigFileContent(config.config ?? {}, ts.sys, root).options;
  const program = ts.createProgram([entry], options);
  const source = program.getSourceFile(entry);
  if (!source) throw new Error('Cannot inspect ledger-writer.ts exports');
  const checker = program.getTypeChecker();
  const module = checker.getSymbolAtLocation(source);
  if (!module) return [];

  function fromWriter(symbol: ts.Symbol | undefined, seen: Set<ts.Symbol>): boolean {
    if (!symbol || seen.has(symbol)) return false;
    seen.add(symbol);
    if ((symbol.flags & ts.SymbolFlags.Alias) !== 0
      && fromWriter(checker.getAliasedSymbol(symbol), seen)) return true;
    return symbol.getDeclarations()?.some((decl) => {
      if (isWriter(symbol, decl.getSourceFile().fileName)) return true;
      if (decl.getSourceFile() !== source) return false;
      if (ts.isVariableDeclaration(decl) && decl.initializer) return forwarded(decl.initializer, seen);
      if (ts.isExportAssignment(decl)) return forwarded(decl.expression, seen);
      return false;
    }) ?? false;
  }

  function forwarded(node: ts.Node, seen: Set<ts.Symbol>): boolean {
    if (ts.isFunctionLike(node)) return false; // A mediated function isn't an exported binding to the raw writer.
    if (ts.isIdentifier(node) && fromWriter(checker.getSymbolAtLocation(node), seen)) return true;
    if (ts.isShorthandPropertyAssignment(node)
      && fromWriter(checker.getShorthandAssignmentValueSymbol(node), seen)) return true;
    return ts.forEachChild(node, (child) => forwarded(child, seen) || undefined) ?? false;
  }

  return checker.getExportsOfModule(module)
    .filter((symbol) => fromWriter(symbol, new Set()))
    .map((symbol) => symbol.getName());
}

const leaks = findLeaks(resolve(process.argv[2] ?? process.cwd()));
if (leaks.length) {
  process.stderr.write('single-ledger-writer-no-reexport: ledger exports raw writer binding(s): ' + leaks.join(', ') + '\n');
  process.exitCode = 1;
}
