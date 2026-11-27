import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
const traverse = traverseModule.default;

const property = (object, name) => object?.type === 'ObjectExpression'
  ? object.properties.find(p => p.type === 'ObjectProperty' &&
      !p.computed && (p.key.name === name || p.key.value === name))?.value
  : undefined;

// Custom profile only: preserve input validation and counter consumption.
// Fail closed on an unexpected bundle layout rather than removing unrelated reports.
export function suppressUntrustedInputReports(code) {
  const ast = parse(code, {sourceType: 'module'});
  const matches = [];
  traverse(ast, {
    ForOfStatement(p) {
      const body = p.node.body;
      if (body.type !== 'BlockStatement') return;
      for (const statement of body.body) {
        const call = statement.type === 'ExpressionStatement' ? statement.expression : null;
        if (call?.type !== 'CallExpression' ||
            call.callee.type !== 'MemberExpression' ||
            call.callee.object.type !== 'ThisExpression' ||
            call.callee.computed || call.callee.property.name !== 'add') continue;
        const report = call.arguments[0];
        if (property(report, 'kind')?.value !== 'client_hook' ||
            property(property(report, 'detail'), 'reasons')?.value !== 'untrusted-input') continue;
        if (body.body.length !== 2 || body.body[0].type !== 'VariableDeclaration' ||
            statement !== body.body[1]) throw Error('Unexpected untrusted-input report loop');
        matches.push(body);
      }
    }
  });
  if (matches.length !== 1) throw Error('Expected exactly one untrusted-input report loop; found ' + matches.length);
  const {start, end} = matches[0];
  return code.slice(0, start) + '{ /* Custom test profile: consume counts without emitting reports. */ }' + code.slice(end);
}
