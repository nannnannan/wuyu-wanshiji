import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(process.argv[2] ?? process.cwd());
const server = join(root, 'apps', 'server', 'src');
const engine = join(server, 'engine');
const secret = join(server, 'domain', 'lore', 'read', 'secret');
const matches = (file: string, specifier: ts.Node | undefined): boolean =>
  !!specifier && ts.isStringLiteralLike(specifier)
  && resolve(dirname(file), specifier.text).replace(/\.[cm]?[jt]s$/u, '') === secret;

function check(file: string) {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const report = () => {
    process.stderr.write('self-secret-only: ' + relative(root, file) + ' may import only SelfSecretCapability\n');
    process.exitCode = 1;
  };
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && matches(file, node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      if (!clause || clause.name || !named || !ts.isNamedImports(named) || !named.elements.length
        || named.elements.some((binding) => (binding.propertyName ?? binding.name).text !== 'SelfSecretCapability')) report();
    } else if (ts.isExportDeclaration(node) && matches(file, node.moduleSpecifier)) report();
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require')) && matches(file, node.arguments[0])) report();
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)
      && matches(file, node.moduleReference.expression)) report();
    ts.forEachChild(node, walk);
  };
  walk(src);
}
const npc = join(engine, 'pipeline', 'npc-intent.ts');
if (existsSync(npc)) check(npc);
const seasonActor = join(engine, 'world', 'actor.ts');
if (existsSync(seasonActor)) check(seasonActor);
for (const directory of [join(engine, 'life'), join(engine, 'companion')]) {
  if (!existsSync(directory)) continue;
  for (const item of readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (item.isFile() && /\.[cm]?[jt]s$/u.test(item.name)) check(join(item.parentPath, item.name));
  }
}
