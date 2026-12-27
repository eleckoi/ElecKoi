import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = createRequire(require.resolve('@deepseek-ai/dsh-typert-generator/package.json'))('typescript');

/** Static CSS from the official Client registration metadata. */
export function clientStylesheets(source) {
  const parsed = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const staticText = node => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span => span.literal.text).join('');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return staticText(node.left) + staticText(node.right);
    return '';
  };
  const sheets = new Map();
  const collect = node => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && node.name.text.endsWith('.css')
      && ts.isObjectLiteralExpression(node.initializer)) {
      const text = node.initializer.properties.find(prop => ts.isPropertyAssignment(prop) && prop.name.getText(parsed) === 'text');
      if (text && ts.isArrowFunction(text.initializer)) sheets.set(node.name.text, staticText(text.initializer.body));
    }
    ts.forEachChild(node, collect);
  };
  collect(parsed);
  return sheets;
}

export function primitiveClientStyles() {
  const source = readFileSync(require.resolve('@deepseek-ai/dsh-client-ui-primitives/client'), 'utf8');
  return [...clientStylesheets(source).values()].join('\n');
}

export function clientStyleStaticText(source, moduleName) {
  const matches = [...clientStylesheets(source)].filter(([path]) => path.endsWith(`/${moduleName}.module.css`));
  if (matches.length !== 1 || !matches[0][1]) throw new Error(`Missing installed stylesheet: ${moduleName}`);
  return matches[0][1];
}

export function browserThemeCss() {
  const source = readFileSync(require.resolve('@deepseek-ai/dsh-client-ui-theme/client'), 'utf8');
  const sheets = clientStylesheets(source);
  return ['base', 'corner-shape', 'design-platform', 'gradient-shadow-text', 'focus', 'scrollbar'].map(name => {
    const css = sheets.get(`src/styles/${name}.css`);
    if (!css) throw new Error(`Locked DSH theme stylesheet is missing: ${name}`);
    return css;
  }).join('\n');
}
