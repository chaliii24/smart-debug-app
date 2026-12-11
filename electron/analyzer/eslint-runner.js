/**
 * ESLint integration.
 *
 * We build a self-contained flat config so SmartDebug can analyse a project without
 * depending on (or modifying) the project's own ESLint setup. The project's config is
 * deliberately ignored: the assistant must behave identically in every workspace.
 */
import { Linter } from 'eslint';
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import { smartDebugPlugin } from './custom-rules.js';

const JS_FILES = ['**/*.{js,jsx,mjs,cjs}'];
const TS_FILES = ['**/*.{ts,tsx}'];
const ALL_FILES = ['**/*.{js,jsx,mjs,cjs,ts,tsx}'];

const sharedRules = {
  eqeqeq: ['warn', 'smart'],
  'no-debugger': 'warn',
  'no-var': 'warn',
  'no-undef': 'off',
  'no-console': 'off',
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  'no-empty': ['warn', { allowEmptyCatch: false }],
  'smartdebug/no-console-log': 'warn',
  'smartdebug/no-async-foreach': 'warn',
  'smartdebug/no-innerhtml': 'warn',
  'smartdebug/no-hardcoded-secret': 'warn',
  'smartdebug/no-empty-catch': 'warn',
};

const sharedReactRules = {
  ...react.configs.flat.recommended.rules,
  ...reactHooks.configs.flat.recommended.rules,
  'react/react-in-jsx-scope': 'off',
  'react/jsx-uses-react': 'off',
  'react/prop-types': 'off',
  'react/display-name': 'off',
  'react/no-unescaped-entities': 'off',
  'react/jsx-no-target-blank': ['warn', { allowReferrer: false }],
  // React Compiler advice. This pattern works at runtime, so keep it a warning.
  'react-hooks/set-state-in-effect': 'warn',
};

const jsConfig = {
  name: 'smartdebug/javascript',
  files: JS_FILES,
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: {
      ...globals.browser,
      ...globals.node,
      ...globals.es2024,
    },
  },
  plugins: {
    react,
    'react-hooks': reactHooks,
    smartdebug: smartDebugPlugin,
  },
  settings: {
    react: { version: '19.0' },
  },
  rules: {
    ...js.configs.recommended.rules,
    ...sharedRules,
    ...sharedReactRules,
  },
};

const tsConfig = {
  name: 'smartdebug/typescript',
  files: TS_FILES,
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 'latest',
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: {
      ...globals.browser,
      ...globals.node,
      ...globals.es2024,
    },
  },
  plugins: {
    '@typescript-eslint': tseslint.plugin,
    react,
    'react-hooks': reactHooks,
    smartdebug: smartDebugPlugin,
  },
  settings: {
    react: { version: '19.0' },
  },
  rules: {
    ...tseslint.configs.recommended.rules,
    ...sharedRules,
    ...sharedReactRules,
    'no-unused-vars': 'off',
    '@typescript-eslint/no-unused-vars': [
      'warn',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-empty-object-type': 'off',
    '@typescript-eslint/ban-ts-comment': 'off',
    '@typescript-eslint/no-unused-expressions': 'off',
  },
};

const baseConfig = [
  {
    name: 'smartdebug/base',
    files: ALL_FILES,
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
  },
  jsConfig,
  tsConfig,
];

let cachedLinter = null;
let cachedRoot = null;

function linterFor(projectRoot) {
  if (cachedLinter && cachedRoot === projectRoot) return cachedLinter;
  cachedLinter = new Linter({ cwd: projectRoot });
  cachedRoot = projectRoot;
  return cachedLinter;
}

function severityOf(message) {
  if (message.fatal || message.severity === 2) return 'error';
  if (message.severity === 1) return 'warning';
  return 'info';
}

const CORE_EXPLANATIONS = {
  'no-var': '`var` is function scoped and hoisted, which makes bugs harder to reason about. Use `let` for reassigned values and `const` otherwise; both are block scoped.',
  'prefer-const': 'This binding is never reassigned, so `const` documents the intent and prevents accidental writes later.',
  eqeqeq: 'Loose equality coerces types, so `0 == ""` and `null == undefined` are both true. Strict equality avoids surprises.',
  'no-debugger': 'The `debugger` statement pauses execution whenever developer tools are open, which can freeze the page for users.',
  'no-unused-vars': 'An unused binding usually means dead code or a typo. Remove it, or prefix the name with an underscore if the signature must stay.',
  'no-empty': 'An empty block hides the fact that nothing happened. Add a comment explaining why, or handle the case.',
  'no-console': 'Console output is not a logging strategy in production. Use a logger or remove the call.',
  'no-undef': 'This identifier is not declared in the file or in the configured globals, so it will throw a ReferenceError at runtime.',
  'no-unreachable': 'This code can never run because control flow already left the block. Remove it or fix the preceding statement.',
  'no-dupe-keys': 'The object literal defines the same key twice; the later value silently wins.',
  'no-redeclare': 'The same name is declared twice in one scope, so the earlier value is shadowed.',
  'no-constant-condition': 'The condition is constant, so the branch is either always or never taken. This is usually a mistake.',
  'no-useless-escape': 'This escape sequence has no effect in the current context and makes the pattern harder to read.',
  'no-prototype-builtins': 'Calling `hasOwnProperty` directly on an object can be shadowed. Use `Object.prototype.hasOwnProperty.call(obj, key)` or `Object.hasOwn`.',
  'no-fallthrough': 'This `switch` case falls through to the next one without an explicit `break`, `return` or comment.',
  'no-async-promise-executor': 'Passing an async function to `new Promise` swallows errors thrown after the first await.',
  'require-atomic-updates': 'A value is read, awaited, then written back; a concurrent update in between can be lost.',
  'no-self-assign': 'A value is assigned to itself, which has no effect and usually signals a typo.',
  'no-cond-assign': 'An assignment inside a condition is easy to misread as a comparison. Wrap it in parentheses if it is intentional.',
  'no-control-regex': 'Control characters in a regular expression are almost always accidental and can behave unexpectedly.',
  'no-unsafe-finally': 'A `return`, `throw` or `break` inside `finally` discards the value or error from the `try` block.',
  'valid-typeof': '`typeof` is compared with a string that is not a valid type name, so the check never behaves as intended.',
  'use-isnan': 'Compare with `Number.isNaN(value)` instead of `value === NaN`; NaN is never equal to itself.',
  'no-duplicate-case': 'Two `case` labels in the same `switch` are identical, so the second one is unreachable.',
  'no-func-assign': 'This function declaration is reassigned, which is often accidental and breaks references captured earlier.',
  'no-import-assign': 'Imported bindings are read-only. Mutating them throws at runtime.',
  'no-loss-of-precision': 'This numeric literal cannot be represented exactly as a JavaScript number, so it is silently rounded.',
  'no-obj-calls': 'This global is not a function, so calling it throws at runtime.',
  'no-setter-return': 'A setter must not return a value; the returned value is ignored and suggests confused intent.',
  'no-unsafe-negation': 'The negation applies to the left operand before the comparison, which inverts the intended check.',
  'no-compare-neg-zero': '`-0` compares equal to `0`. Use `Object.is(value, -0)` when the distinction matters.',
  'no-template-curly-in-string': 'The string contains `${…}` but is not a template literal, so it will be rendered literally.',
  'getter-return': 'A getter must return a value; otherwise reads produce `undefined`.',
  'for-direction': 'The loop counter moves away from the stop condition, so the loop never terminates.',
};

function explain(message) {
  if (message.fatal) {
    return 'ESLint could not parse this file. Fix the syntax error first; other diagnostics for this file may be incomplete.';
  }
  if (!message.ruleId) {
    return 'ESLint reported an issue without a rule identifier.';
  }
  if (CORE_EXPLANATIONS[message.ruleId]) {
    return CORE_EXPLANATIONS[message.ruleId];
  }
  if (message.ruleId === 'react-hooks/set-state-in-effect') {
    return 'This effect calls setState directly. The code usually works, but React recommends computing derived state during render or updating state in the event that caused the change. Treat this as an improvement, not a failure.';
  }
  if (message.ruleId.startsWith('smartdebug/')) {
    return 'SmartDebug built-in rule. It targets common mistakes that are easy to miss during review.';
  }
  if (message.ruleId.startsWith('react')) {
    return 'React best-practice rule from eslint-plugin-react. The flagged pattern commonly leads to rendering bugs or accessibility problems.';
  }
  if (message.ruleId.startsWith('@typescript-eslint')) {
    return 'TypeScript-aware rule. The flagged code is likely to fail type checking or hide a real bug.';
  }
  return `ESLint core rule "${message.ruleId}" flagged this pattern. Fixing it removes a known source of subtle runtime bugs.`;
}

/**
 * Lint a single file. Returns an empty result (with `error`) when ESLint itself fails,
 * so the caller can fall back to the built-in rule engine.
 */
export function lintFile({ content, file, projectRoot }) {
  try {
    const linter = linterFor(projectRoot);
    const messages = linter.verify(content, baseConfig, { filename: file, fix: true });

    return {
      ok: true,
      messages: messages.map((message) => ({
        ruleId: message.ruleId ?? (message.fatal ? 'parse-error' : null),
        severity: severityOf(message),
        description: message.message,
        explanation: explain(message),
        line: message.line ?? 1,
        column: message.column ?? 1,
        endLine: message.endLine ?? null,
        endColumn: message.endColumn ?? null,
        confidence: message.fatal ? 0.99 : message.severity === 2 ? 0.9 : 0.8,
        fix: message.fix ?? null,
      })),
    };
  } catch (error) {
    return {
      ok: false,
      messages: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
