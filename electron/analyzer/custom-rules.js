/**
 * Custom ESLint rules that encode common JavaScript/React mistakes and
 * provide safe autofixes where possible.
 */
export const smartDebugPlugin = {
  meta: {
    name: 'smartdebug',
    version: '1.0.0',
  },
  rules: {
    'no-console-log': {
      meta: {
        type: 'suggestion',
        docs: { description: 'Disallow leftover console.log/debug calls.' },
        fixable: 'code',
        messages: {
          unexpected:
            'Remove this console call before shipping. Use a structured logger if the output is intentional.',
        },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== 'MemberExpression' ||
              callee.computed ||
              callee.object.type !== 'Identifier' ||
              callee.object.name !== 'console' ||
              !['log', 'debug'].includes(callee.property.name)
            ) {
              return;
            }

            const statement = node.parent;
            context.report({
              node,
              messageId: 'unexpected',
              fix:
                statement?.type === 'ExpressionStatement'
                  ? (fixer) => fixer.remove(statement)
                  : null,
            });
          },
        };
      },
    },

    'no-async-foreach': {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Disallow async callbacks passed to Array.prototype.forEach, which are not awaited.',
        },
        messages: {
          asyncForEach:
            'forEach does not await async callbacks. Use a for...of loop with await, or Promise.all(items.map(async ...)).',
        },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee.type !== 'MemberExpression' ||
              callee.computed ||
              callee.property.type !== 'Identifier' ||
              callee.property.name !== 'forEach'
            ) {
              return;
            }
            const callback = node.arguments?.[0];
            if (
              callback &&
              (callback.type === 'ArrowFunctionExpression' ||
                callback.type === 'FunctionExpression') &&
              callback.async
            ) {
              context.report({ node: callback, messageId: 'asyncForEach' });
            }
          },
        };
      },
    },

    'no-innerhtml': {
      meta: {
        type: 'problem',
        docs: { description: 'Warn about innerHTML/outerHTML assignments (XSS risk).' },
        messages: {
          unsafe:
            'Avoid assigning to innerHTML/outerHTML with dynamic content. Prefer textContent or sanitize the HTML first.',
        },
        schema: [],
      },
      create(context) {
        return {
          AssignmentExpression(node) {
            if (node.operator !== '=') return;
            const left = node.left;
            if (
              left.type === 'MemberExpression' &&
              !left.computed &&
              left.property.type === 'Identifier' &&
              ['innerHTML', 'outerHTML'].includes(left.property.name)
            ) {
              context.report({ node, messageId: 'unsafe' });
            }
          },
        };
      },
    },

    'no-hardcoded-secret': {
      meta: {
        type: 'problem',
        docs: { description: 'Warn about likely secrets stored in source code.' },
        messages: {
          secret:
            'This looks like a hardcoded secret. Move it to an environment variable or a local secret store.',
        },
        schema: [],
      },
      create(context) {
        const SECRET_NAME =
          /(api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key|access[_-]?key)/i;

        function check(name, valueNode) {
          if (!name || !SECRET_NAME.test(name)) return;
          if (!valueNode || valueNode.type !== 'Literal') return;
          if (typeof valueNode.value !== 'string') return;
          const value = valueNode.value.trim();
          if (value.length < 8) return;
          if (/^(process\.env|import\.meta\.env|your[_-]?|replace[_-]?me|example|changeme)/i.test(value)) {
            return;
          }
          context.report({ node: valueNode, messageId: 'secret' });
        }

        return {
          VariableDeclarator(node) {
            if (node.id.type === 'Identifier' && node.init) {
              check(node.id.name, node.init);
            }
          },
          Property(node) {
            if (!node.computed && node.key.type === 'Identifier' && node.value) {
              check(node.key.name, node.value);
            }
          },
          AssignmentExpression(node) {
            if (
              node.left.type === 'MemberExpression' &&
              !node.left.computed &&
              node.left.property.type === 'Identifier'
            ) {
              check(node.left.property.name, node.right);
            }
          },
        };
      },
    },

    'no-empty-catch': {
      meta: {
        type: 'suggestion',
        docs: { description: 'Disallow empty catch blocks that swallow errors.' },
        fixable: 'code',
        messages: {
          empty:
            'This catch block silently ignores the error. Handle it, log it, or rethrow it.',
        },
        schema: [],
      },
      create(context) {
        return {
          CatchClause(node) {
            if (node.body?.body?.length !== 0) return;
            context.report({
              node: node.body,
              messageId: 'empty',
              fix: (fixer) =>
                fixer.replaceText(
                  node.body,
                  '{\n    // TODO: handle or rethrow this error\n  }'
                ),
            });
          },
        };
      },
    },
  },
};
