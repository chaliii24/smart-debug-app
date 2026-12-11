/**
 * Project knowledge map.
 *
 * This module turns the raw project files into a local description of the code base:
 * files, functions, classes, components, imports, dependencies, entry points, database
 * tables and tests. It uses the TypeScript parser that ships with the project, so no
 * network access and no extra tool is needed.
 */
import ts from 'typescript';
import { hashContent } from './project-files.js';
import { languageForFile } from '../shared/constants.js';

const MAX_FUNCTIONS_PER_FILE = 80;
const MAX_QUERIES = 400;
const MAX_FILES = 2000;
const FUNCTION_KINDS = new Set(['function', 'arrow', 'method']);

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function scriptKindFor(filePath) {
  if (/\.tsx$/i.test(filePath)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(filePath)) return ts.ScriptKind.JSX;
  if (/\.ts$/i.test(filePath)) return ts.ScriptKind.TS;
  if (/\.mjs$/i.test(filePath)) return ts.ScriptKind.JS;
  return ts.ScriptKind.JS;
}

function commentText(sourceFile, node) {
  const full = node.getFullText(sourceFile);
  const match = /^\s*\/\*\*?([\s\S]*?)\*\/\s*/.exec(full);
  if (!match) return '';
  return match[1]
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 400);
}

function hasModifier(node, kind) {
  return Boolean(node.modifiers?.some((modifier) => modifier.kind === kind));
}

function isExported(node) {
  return hasModifier(node, ts.SyntaxKind.ExportKeyword) || hasModifier(node, ts.SyntaxKind.DefaultKeyword);
}

function importsOf(sourceFile) {
  const imports = [];
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push({
        specifier: statement.moduleSpecifier.text,
        line: lineOf(sourceFile, statement),
      });
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      imports.push({
        specifier: statement.moduleSpecifier.text,
        line: lineOf(sourceFile, statement),
      });
    }
  }
  return imports;
}

function exportedNames(sourceFile) {
  const names = new Set();
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) names.add('default');
    if (!isExported(statement)) continue;
    if (statement.name && ts.isIdentifier(statement.name)) names.add(statement.name.text);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) names.add(element.name.text);
    }
  }
  return [...names];
}

function looksLikeComponent(name, node, sourceFile) {
  if (!/^[A-Z]/.test(name)) return false;
  const text = node.getText(sourceFile);
  return /<[A-Za-z][\s\S]*?>/.test(text) || /React\.createElement/.test(text);
}

function collectFromSource(filePath, content) {
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(filePath)
  );

  const functions = [];
  const classes = [];
  const components = [];

  const recordFunction = (name, node, kind, extra = {}) => {
    if (functions.length >= MAX_FUNCTIONS_PER_FILE) return;
    functions.push({
      name: name || '(anonymous)',
      line: lineOf(sourceFile, node),
      kind,
      exported: isExported(node),
      async: hasModifier(node, ts.SyntaxKind.AsyncKeyword),
      ...extra,
    });
  };

  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      const name = node.name.text;
      recordFunction(name, node, 'function');
      if (looksLikeComponent(name, node, sourceFile)) {
        components.push({ name, line: lineOf(sourceFile, node), exported: isExported(node) });
      }
    } else if (ts.isClassDeclaration(node)) {
      const name = node.name?.text ?? '(anonymous)';
      classes.push({
        name,
        line: lineOf(sourceFile, node),
        exported: isExported(node),
        methods: (node.members ?? [])
          .filter((member) => ts.isMethodDeclaration(member) && member.name && ts.isIdentifier(member.name))
          .slice(0, 40)
          .map((member) => member.name.text),
      });
      if (looksLikeComponent(name, node, sourceFile)) {
        components.push({ name, line: lineOf(sourceFile, node), exported: isExported(node) });
      }
    } else if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
      recordFunction(node.name.text, node, 'method');
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      const name = node.name.text;
      recordFunction(name, node, ts.isArrowFunction(node.initializer) ? 'arrow' : 'function');
      if (looksLikeComponent(name, node.initializer, sourceFile)) {
        components.push({ name, line: lineOf(sourceFile, node), exported: isExported(node) });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  const exports = exportedNames(sourceFile);
  const doc = commentText(sourceFile, sourceFile) || commentText(sourceFile, sourceFile.statements[0] ?? sourceFile);
  const description =
    doc ||
    [
      exports.length ? `Exports ${exports.slice(0, 6).join(', ')}.` : '',
      functions.length ? `${functions.length} function${functions.length === 1 ? '' : 's'}.` : '',
      components.length ? `Components: ${components.slice(0, 5).map((entry) => entry.name).join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ') ||
    'No exported API was detected.';

  return {
    description,
    functions,
    classes,
    components,
    imports: importsOf(sourceFile),
    exports,
  };
}

const QUERY_PATTERN =
  /\b(SELECT\s+[\s\S]{0,240}?\s+FROM\s+\w+|INSERT\s+INTO\s+\w+|UPDATE\s+\w+\s+SET\s+[\s\S]{0,160}?|DELETE\s+FROM\s+\w+|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?\w+)/gi;

function collectQueries(filePath, content) {
  const queries = [];
  let match;
  const source = String(content ?? '');
  QUERY_PATTERN.lastIndex = 0;
  while ((match = QUERY_PATTERN.exec(source)) !== null && queries.length < 80) {
    const before = source.slice(0, match.index);
    queries.push({
      file: filePath,
      line: before.split('\n').length,
      statement: match[1].replace(/\s+/g, ' ').slice(0, 200),
      kind: /^select/i.test(match[1])
        ? 'select'
        : /^insert/i.test(match[1])
          ? 'insert'
          : /^update/i.test(match[1])
            ? 'update'
            : /^delete/i.test(match[1])
              ? 'delete'
              : 'schema',
    });
  }
  return queries;
}

function collectSchemaTables(filePath, content) {
  if (!/(\.sql|schema\.prisma|schema\.graphql)$/i.test(filePath)) return [];
  const tables = [];
  const source = String(content ?? '');

  const sqlPattern = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[\]]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*;/gi;
  let match;
  while ((match = sqlPattern.exec(source)) !== null) {
    const columns = match[2]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !/^(primary|foreign|unique|constraint|check|key)\b/i.test(line))
      .map((line) => line.split(/\s+/)[0].replace(/[`"[\],]/g, ''))
      .filter(Boolean)
      .slice(0, 40);
    tables.push({ name: match[1], columns, file: filePath });
  }

  const prismaPattern = /model\s+(\w+)\s*\{([\s\S]*?)\}/g;
  while ((match = prismaPattern.exec(source)) !== null) {
    const columns = match[2]
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((name) => name && !name.startsWith('@@') && !name.startsWith('//'))
      .slice(0, 40);
    tables.push({ name: match[1], columns, file: filePath });
  }

  return tables;
}

function isTestFile(filePath) {
  return /(^|\/)(__tests__|tests?|spec)\//i.test(filePath) || /\.(test|spec)\.[^.]+$/i.test(filePath);
}

function isConfigFile(filePath) {
  return /(^|\/)(package\.json|tsconfig[^/]*\.json|vite\.config\.[^.]+|\.eslintrc[^/]*|eslint\.config\.[^.]+|webpack\.config\.[^.]+|babel\.config\.[^.]+|\.env\.example|docker-compose[^/]*|Dockerfile)$/i.test(
    filePath
  );
}

function resolveImport(fromFile, specifier, fileSet) {
  if (!specifier.startsWith('.')) return null;
  const base = fromFile.split('/').slice(0, -1).join('/');
  const target = `${base ? `${base}/` : ''}${specifier}`.replace(/\/\.\//g, '/');
  const candidates = [
    target,
    `${target}.js`,
    `${target}.jsx`,
    `${target}.ts`,
    `${target}.tsx`,
    `${target}.mjs`,
    `${target}.cjs`,
    `${target}/index.js`,
    `${target}/index.jsx`,
    `${target}/index.ts`,
    `${target}/index.tsx`,
  ].map((candidate) => normalizeRelative(candidate));
  return candidates.find((candidate) => fileSet.has(candidate)) ?? null;
}

function normalizeRelative(value) {
  const parts = [];
  for (const segment of String(value).replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

function detectEntryPoints(files, knowledgeFiles, packageJson) {
  const entryPoints = [];
  const add = (file, reason) => {
    if (file && files.has(file) && !entryPoints.some((entry) => entry.path === file)) {
      entryPoints.push({ path: file, reason });
    }
  };

  if (packageJson?.main) add(normalizeRelative(packageJson.main), 'package.json main');
  add('index.html', 'HTML entry point');
  add('src/main.jsx', 'Renderer entry point');
  add('src/main.js', 'Application entry point');
  add('src/main.tsx', 'Renderer entry point');
  add('src/index.js', 'Application entry point');
  add('src/index.jsx', 'Renderer entry point');
  add('src/index.ts', 'Application entry point');
  add('src/App.jsx', 'Root component');
  add('src/App.tsx', 'Root component');
  add('server.js', 'Server entry point');
  add('server/index.js', 'Server entry point');
  add('app.js', 'Server entry point');
  add('index.js', 'Application entry point');

  const scripts = packageJson?.scripts ?? {};
  if (scripts.dev || scripts.start) {
    entryPoints.push({ path: 'package.json', reason: `npm script: ${scripts.dev ? 'dev' : 'start'}` });
  }

  for (const file of knowledgeFiles) {
    if (entryPoints.length >= 24) break;
    if (file.components.some((component) => /^(App|Root|Main|Layout)$/.test(component.name))) {
      add(file.path, `Contains the ${file.components[0].name} component`);
    }
  }

  return entryPoints;
}

/**
 * Build the knowledge map.
 * @param {{project: object, files: {path: string, content: string}[], packageJson?: object}} input
 */
export function buildKnowledgeMap({ project, files = [], packageJson = null }) {
  const limited = files.slice(0, MAX_FILES);
  const fileSet = new Set(limited.map((file) => normalizeRelative(file.path)));

  const knowledgeFiles = [];
  const allFunctions = [];
  const allClasses = [];
  const allComponents = [];
  const dependencies = [];
  const externalDependencies = new Set();
  const queries = [];
  const tables = [];
  const tests = [];
  const configs = [];

  for (const file of limited) {
    const filePath = normalizeRelative(file.path);
    const content = String(file.content ?? '');
    const language = languageForFile(filePath);
    const entry = {
      path: filePath,
      language,
      size: content.length,
      hash: hashContent(content),
      description: '',
      functions: [],
      classes: [],
      components: [],
      imports: [],
      exports: [],
      isTest: isTestFile(filePath),
    };

    if (/\.(js|jsx|mjs|cjs|ts|tsx)$/i.test(filePath)) {
      try {
        const parsed = collectFromSource(filePath, content);
        entry.description = parsed.description;
        entry.functions = parsed.functions;
        entry.classes = parsed.classes;
        entry.components = parsed.components;
        entry.imports = parsed.imports;
        entry.exports = parsed.exports;

        for (const imported of parsed.imports) {
          const resolved = resolveImport(filePath, imported.specifier, fileSet);
          if (resolved) {
            dependencies.push({ from: filePath, to: resolved, line: imported.line });
          } else if (!imported.specifier.startsWith('.')) {
            externalDependencies.add(imported.specifier);
          }
        }
      } catch {
        entry.description = 'This file could not be parsed. It may contain a syntax error.';
      }
    } else if (/\.(html|htm)$/i.test(filePath)) {
      const title = /<title>([^<]{1,120})<\/title>/i.exec(content)?.[1]?.trim();
      entry.description = title ? `HTML page: ${title}.` : 'HTML page.';
      entry.scripts = [...content.matchAll(/<script[^>]*src=["']([^"']+)["']/gi)]
        .map((match) => match[1])
        .slice(0, 20);
    } else if (/\.css$/i.test(filePath)) {
      entry.description = `Stylesheet with ${(content.match(/{/g) ?? []).length} rule blocks.`;
    } else if (/\.sql$/i.test(filePath)) {
      entry.description = 'Database schema or migration file.';
    } else {
      entry.description = 'Project file.';
    }

    if (entry.isTest) tests.push(filePath);
    if (isConfigFile(filePath)) configs.push(filePath);

    for (const fn of entry.functions) allFunctions.push({ ...fn, file: filePath });
    for (const cls of entry.classes) allClasses.push({ ...cls, file: filePath });
    for (const component of entry.components) allComponents.push({ ...component, file: filePath });

    const fileQueries = collectQueries(filePath, content);
    for (const query of fileQueries) {
      if (queries.length < MAX_QUERIES) queries.push(query);
    }
    tables.push(...collectSchemaTables(filePath, content));

    knowledgeFiles.push(entry);
  }

  const entryPoints = detectEntryPoints(fileSet, knowledgeFiles, packageJson);
  const businessLogic = allFunctions
    .filter((fn) => fn.exported && fn.kind !== 'method')
    .slice(0, 60)
    .map((fn) => ({
      name: fn.name,
      file: fn.file,
      line: fn.line,
      summary: `Exported ${fn.kind}${fn.async ? ' (async)' : ''} used by other modules.`,
    }));

  const directories = new Map();
  for (const file of knowledgeFiles) {
    const parts = file.path.split('/');
    parts.pop();
    const directory = parts.join('/') || '.';
    directories.set(directory, (directories.get(directory) ?? 0) + 1);
  }

  return {
    projectId: project.id,
    projectName: project.name,
    generatedAt: new Date().toISOString(),
    files: knowledgeFiles,
    directories: [...directories.entries()]
      .map(([path, files]) => ({ path, files }))
      .sort((a, b) => a.path.localeCompare(b.path)),
    dependencies,
    externalDependencies: [...externalDependencies].sort().slice(0, 300),
    functions: allFunctions.slice(0, 1500),
    classes: allClasses.slice(0, 500),
    components: allComponents.slice(0, 500),
    businessLogic,
    entryPoints,
    database: { tables, queries },
    tests,
    configs,
    package: packageJson
      ? {
          name: packageJson.name ?? null,
          version: packageJson.version ?? null,
          scripts: packageJson.scripts ?? {},
          dependencies: packageJson.dependencies ?? {},
          devDependencies: packageJson.devDependencies ?? {},
        }
      : null,
    stats: {
      files: knowledgeFiles.length,
      functions: allFunctions.length,
      classes: allClasses.length,
      components: allComponents.length,
      imports: dependencies.length,
      tables: tables.length,
      queries: queries.length,
      tests: tests.length,
      entryPoints: entryPoints.length,
    },
  };
}

/** A short summary of the map for the dashboard and the report. */
export function summarizeKnowledge(knowledge) {
  if (!knowledge) return null;
  return {
    generatedAt: knowledge.generatedAt,
    stats: knowledge.stats,
    entryPoints: knowledge.entryPoints.slice(0, 12),
    databaseTables: knowledge.database.tables.slice(0, 30).map((table) => ({
      name: table.name,
      file: table.file,
      columns: table.columns.length,
    })),
    tests: knowledge.tests.slice(0, 30),
    package: knowledge.package,
  };
}
