'use strict';

// What a dependency manifest adds (rule 15 of memory/holds.md). Pure: the caller passes the texts.
//
// Each format has a small strict reader. It sorts every part of a file into a dependency, a package source, a forced
// version, known other data, or `unknown`. It guesses nothing: a part it cannot sort is `unknown`, a file it cannot
// read is `unreadable`, and a new one of either stops the card unless the confirmed plan states the changed line. A JSON,
// XML or TOML file that is no valid file of its kind is `broken`: it is repaired, not asked about.

const crypto = require('node:crypto');

const MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|setup\.py|setup\.cfg|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|[^/]+\.csproj|packages\.config)$/i;

class Unreadable extends Error {}
class Broken extends Error {}
const giveUp = (why) => {
  throw new Unreadable(why);
};
const broken = (why) => {
  throw new Broken(why);
};

// pip also ends a line at these two characters, which a split at \n does not.
const UNICODE_BREAKS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`);

// ---- the items a reader gives ----

const dep = (name, spec = '', source = '', more = {}) => ({ type: 'dep', name, key: more.key || name.toLowerCase(), spec, source, states: source ? [more.state || spec] : [], ...more });
const sourceItem = (value, states) => ({ type: 'source', value, states });
const forced = (name, spec, states) => ({ type: 'forced', name, spec, states });
const unknown = (text) => ({ type: 'unknown', text });

const isTable = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !('literal' in v);
const shown = (v) => JSON.stringify(v);
/** Every text inside a value. */
const textsIn = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(textsIn) : []);
/** One `unknown` item for each leaf of a value, with the path to it. */
function unknownLeaves(value, at) {
  if (isTable(value) && Object.keys(value).length > 0) return Object.entries(value).flatMap(([k, v]) => unknownLeaves(v, `${at}.${k}`));
  return [unknown(`${at} = ${shown(value)}`)];
}

/** A source without the reference that selects a version of it (`#v1.2`, `#semver:^1`, the version of an npm alias). */
const sourceIdentity = (spec) => String(spec)
  .replace(/^(npm:(?:@[^/@]+\/)?[^@]+)@.*$/, '$1')
  .replace(/#(?:semver:)?[\w.^~*-]+$/, '');

// ---- package.json and composer.json ----

// A version or a range of the registry. A URL, a git or file source, an alias (each has `:` or `/`) and an archive are not.
const plainNpm = (v) => /^[0-9A-Za-z.*^~<>=| +-]*$/.test(v) && !/^\s*\.|\.(tgz|tar|tar\.gz)\s*$/i.test(v);
const plainOther = (v) => /^[0-9A-Za-z.*^~<>=!|, @+#_-]*$/.test(v) && !/\sas\s/.test(v) && !/\.(tgz|zip|tar|tar\.gz)\s*$/i.test(v);
// A command that installs a package it names.
const INSTALLS = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)(?:\s+-{1,2}[\w=-]+)*\s+[^-\s&|;]|\b(?:npx|bunx)\s+\S|\b(?:pnpm|yarn)\s+dlx\s|\bpip3?\s+install\s|\bcomposer\s+(?:global\s+)?require\s|\bgem\s+install\s|\bgo\s+(?:install|get)\s+\S+@|\bcargo\s+(?:add|install)\s|\bdotnet\s+add\s/;

function jsonObject(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return broken(`it is not valid JSON: ${err.message}`);
  }
  return isTable(value) ? value : broken('it is not a JSON object');
}

function jsonDeps(section, at, plain) {
  if (section === undefined) return [];
  if (!isTable(section)) return unknownLeaves(section, at);
  return Object.entries(section).map(([name, v]) => {
    if (typeof v !== 'string') return unknown(`${at}.${name} = ${shown(v)}`);
    return dep(name, v, plain(v) ? '' : sourceIdentity(v), { key: name, state: v });
  });
}

/** The forced versions of a section, one item for each leaf. */
function jsonForced(section, name = '') {
  if (section === undefined) return [];
  if (isTable(section)) return Object.entries(section).flatMap(([k, v]) => jsonForced(v, name ? `${name} > ${k}` : k));
  const spec = typeof section === 'string' ? section : shown(section);
  const last = name.split(' > ').pop();
  return [forced(last === '.' ? name.split(' > ').slice(-2)[0] : name, spec, [spec])];
}

const scriptItems = (scripts, at) => (isTable(scripts) ? Object.entries(scripts).flatMap(([k, v]) => textsIn(v).filter((t) => INSTALLS.test(t)).map((t) => unknown(`${at}.${k} = ${shown(t)}`))) : []);

const NPM_DEPS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'catalog'];
const NPM_META_WITH_NAME = ['bundleDependencies', 'bundledDependencies', 'peerDependenciesMeta', 'dependenciesMeta'];
function packageJson(text) {
  const j = jsonObject(text);
  const pnpm = isTable(j.pnpm) ? j.pnpm : {};
  const items = NPM_DEPS.flatMap((k) => jsonDeps(j[k], k, plainNpm));
  for (const [group, section] of Object.entries(isTable(j.catalogs) ? j.catalogs : {})) items.push(...jsonDeps(section, `catalogs.${group}`, plainNpm));
  items.push(...jsonDeps(isTable(j.workspaces) ? j.workspaces.catalog : undefined, 'workspaces.catalog', plainNpm));
  items.push(...jsonForced(j.overrides), ...jsonForced(j.resolutions));
  for (const [k, v] of Object.entries(pnpm)) {
    if (/override|patch|extension|depend/i.test(k) && !/BuiltDependencies$/.test(k)) items.push(...jsonForced(v));
  }
  items.push(...scriptItems(j.scripts, 'scripts'));
  for (const [k, v] of Object.entries(j)) {
    if (/depend|override|resolution|catalog/i.test(k) && ![...NPM_DEPS, ...NPM_META_WITH_NAME, 'overrides', 'resolutions', 'catalogs'].includes(k)) items.push(...unknownLeaves(v, k));
  }
  return items;
}

const COMPOSER_META = ['name', 'description', 'type', 'keywords', 'homepage', 'license', 'authors', 'support', 'autoload', 'autoload-dev', 'config', 'version', 'minimum-stability', 'prefer-stable', 'suggest', 'conflict', 'bin', 'archive', 'funding', 'abandoned', 'readme', 'time', 'non-feature-branches', 'scripts-descriptions'];
function composerJson(text) {
  const j = jsonObject(text);
  const items = [...jsonDeps(j.require, 'require', plainOther), ...jsonDeps(j['require-dev'], 'require-dev', plainOther), ...jsonForced(j.replace), ...jsonForced(j.provide)];
  for (const [k, v] of Object.entries(isTable(j.repositories) || Array.isArray(j.repositories) ? j.repositories : {})) {
    const urls = textsIn(v).filter((t) => /[/\\]/.test(t));
    items.push(sourceItem(urls.join(' ') || `${k} ${shown(v)}`, urls.length ? urls : [shown(v)]));
  }
  items.push(...scriptItems(j.scripts, 'scripts'));
  const known = [...COMPOSER_META, 'require', 'require-dev', 'replace', 'provide', 'repositories', 'scripts'];
  for (const [k, v] of Object.entries(j)) if (!known.includes(k)) items.push(...unknownLeaves(v, k));
  return items;
}

// ---- Python requirement strings and requirements files ----

const COMPARE = '(?:===|==|~=|!=|<=|>=|<|>)\\s*[A-Za-z0-9.*+!_-]+\\s*';
const PY_NAME = '([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\\s*(?:\\[[A-Za-z0-9._,\\s-]*\\])?\\s*';
// One whole requirement that asks the package index for a package: a name, extras, versions and a marker. Nothing else.
const REQUIREMENT = new RegExp(`^${PY_NAME}(?:\\(?\\s*${COMPARE}(?:,\\s*${COMPARE})*\\)?)?\\s*(?:;(?!.*(?:\\s-|--|://))[^@\\\\]*)?$`);
const DIRECT = new RegExp(`^${PY_NAME}@\\s*(\\S+)(?:\\s+;(?!.*(?:\\s-|--|://))[^@\\\\]*)?$`);
const pyKey = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');

function requirement(line) {
  const text = String(line).trim();
  const direct = DIRECT.exec(text);
  if (direct) return dep(direct[1], direct[2], sourceIdentity(direct[2]), { key: pyKey(direct[1]), python: true, state: direct[2] });
  const m = REQUIREMENT.exec(text);
  if (!m || /\.(whl|zip|tgz|egg|tar|gz|bz2|xz)$/i.test(m[1])) return null;
  return dep(m[1], text.slice(m[1].length).trim(), '', { key: pyKey(m[1]), python: true });
}
const requirementOr = (value, at) => (typeof value === 'string' && requirement(value)) || unknown(`${at} = ${shown(value)}`);

const SOURCE_OPTION = /^(--index-url|--extra-index-url|--find-links|--trusted-host|-i|-f)(?:\s+|=)(\S+)$/;
const SHORT_SOURCE = /^(-[if])([^\s=]\S*)$/;
const HARMLESS_OPTION = /^(--require-hashes|--prefer-binary|--pre|--(?:no|only)-binary(?:\s+|=)[\w:.,-]+)$/;

function requirements(text) {
  const all = text.split(/\r?\n/);
  // pip would split or join these lines in another way than they are read here.
  if (all.some((l) => /[\u0000-\u0008\u000a-\u001f\u007f\u0085]|\\$/.test(l) || UNICODE_BREAKS.test(l)) || all.slice(0, 2).some((l) => /^\s*#.*coding[:=]/.test(l))) return giveUp('a continued line, a control character or an encoding line');
  return all.map((l) => l.replace(/(^|\s)#.*$/, '').trim()).filter(Boolean).flatMap((line) => {
    const option = SOURCE_OPTION.exec(line) || SHORT_SOURCE.exec(line);
    if (option) return [sourceItem(`${option[1]} ${option[2]}`, [option[2]])];
    if (HARMLESS_OPTION.test(line)) return [];
    return [requirement(line) || unknown(line)];
  });
}

// ---- go.mod ----

const GO_META = ['module', 'go', 'toolchain', 'exclude', 'retract', 'godebug', 'tool'];
const GO_REQUIRE = /^([A-Za-z0-9._~+!/-]+)\s+(v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)$/;
const GO_REPLACE = /^[A-Za-z0-9._~+!/-]+(?:\s+v\S+)?\s*=>\s*([A-Za-z0-9._~+!/-]+)(?:\s+(v\S+))?$/;

function goMod(text) {
  if (text.includes('/*')) return giveUp('a block comment');
  const items = [];
  let block = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)\/\/.*$/, '').trim();
    if (!line) continue;
    if (block && line === ')') {
      block = '';
      continue;
    }
    const opens = !block && /^([a-z]+)\s*\($/.exec(line);
    if (opens) {
      block = opens[1];
      if (![...GO_META, 'require', 'replace'].includes(block)) items.push(unknown(line));
      continue;
    }
    const single = !block && /^([a-z]+)\s+(.*)$/.exec(line);
    const directive = block || (single ? single[1] : '');
    const rest = block ? line : single ? single[2] : line;
    const required = directive === 'require' && GO_REQUIRE.exec(rest);
    const replaced = directive === 'replace' && GO_REPLACE.exec(rest);
    if (required) items.push(dep(required[1], required[2]));
    else if (replaced) items.push(sourceItem(`replace ${rest.replace(/\s+/g, ' ')}`, replaced.slice(1).filter(Boolean)));
    else if (!GO_META.includes(directive)) items.push(unknown(`${directive} ${rest}`.trim()));
  }
  return block ? giveUp('a block that is not closed') : items;
}

// ---- TOML: pyproject.toml, Pipfile, Cargo.toml ----

const TOML_BARE = /^(?:true|false|[+-]?(?:inf|nan)|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|0x[\dA-Fa-f_]+|0o[0-7_]+|0b[01_]+|\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

function parseToml(source) {
  const text = source.replace(/\r\n/g, '\n');
  let at = 0;
  const fail = (why) => broken(`it is not valid TOML (line ${text.slice(0, at).split('\n').length}): ${why}`);
  const take = (re) => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m) at = re.lastIndex;
    return m;
  };
  const space = () => take(/[ \t]*/y);
  const blank = () => take(/(?:\s+|#[^\n]*)*/y);
  const endOfLine = () => {
    if (!take(/[ \t]*(?:#[^\n]*)?(?:\n|$)/y)) fail('text after a value');
  };
  const ESCAPES = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
  const unescape = (s) => s.replace(/\\(?:\n\s*|[ \t]+\n\s*|u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(.))/g, (m, u, U, c) => {
    if (u || U) return String.fromCodePoint(parseInt(u || U, 16));
    if (c === undefined) return '';
    return c in ESCAPES ? ESCAPES[c] : fail(`the escape \\${c}`);
  });
  const string = () => {
    let m;
    if ((m = take(/"""\n?((?:\\[\s\S]|(?!""")[\s\S])*?)"""(?!")/y))) return unescape(m[1]);
    if ((m = take(/'''\n?([\s\S]*?)'''(?!')/y))) return m[1];
    if (/^("""|''')/.test(text.slice(at, at + 3))) return fail('a string that is not closed');
    if ((m = take(/"((?:\\.|[^"\\\n])*)"/y))) return unescape(m[1]);
    if ((m = take(/'([^'\n]*)'/y))) return m[1];
    return null;
  };
  const keyPath = () => {
    const parts = [];
    do {
      space();
      let part = string();
      if (part === null) part = (take(/[A-Za-z0-9_-]+/y) || [fail('a key is expected')])[0];
      parts.push(part);
      space();
    } while (take(/\./y));
    return parts;
  };
  const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
  const tableAt = (table, parts) => parts.reduce((t, key) => {
    if (!own(t, key)) t[key] = Object.create(null);
    const next = Array.isArray(t[key]) ? t[key][t[key].length - 1] : t[key];
    return isTable(next) ? next : fail(`${key} is not a table`);
  }, table);
  const assign = (table, parts, v) => {
    const parent = tableAt(table, parts.slice(0, -1));
    const last = parts[parts.length - 1];
    if (own(parent, last)) fail(`${last} is set two times`);
    parent[last] = v;
  };
  const value = () => {
    const s = string();
    if (s !== null) return s;
    if (/["']/.test(text[at] || '')) return fail('a string that is not closed');
    if (take(/\[/y)) {
      const list = [];
      for (;;) {
        blank();
        if (take(/\]/y)) return list;
        list.push(value());
        blank();
        if (!take(/,/y)) return take(/\]/y) ? list : fail('a list that is not closed');
      }
    }
    if (take(/\{/y)) {
      const table = Object.create(null);
      for (;;) {
        blank();
        if (take(/\}/y)) return table;
        const parts = keyPath();
        if (!take(/=/y)) fail('= is expected');
        space();
        assign(table, parts, value());
        blank();
        if (!take(/,/y)) return take(/\}/y) ? table : fail('a table that is not closed');
      }
    }
    const bare = take(/\d{4}-\d{2}-\d{2} \d{2}:[\d:.+Zz-]*|[^\s,\]}#]+/y);
    if (!bare || !TOML_BARE.test(bare[0])) return fail('a value is expected');
    return bare[0] === 'true' ? true : bare[0] === 'false' ? false : { literal: bare[0] };
  };
  const root = Object.create(null);
  const declared = new Set();
  let current = root;
  for (;;) {
    blank();
    if (at >= text.length) return root;
    if (take(/\[\[/y)) {
      const parts = keyPath();
      if (!take(/\]\]/y)) fail(']] is expected');
      endOfLine();
      const parent = tableAt(root, parts.slice(0, -1));
      const last = parts[parts.length - 1];
      if (!own(parent, last)) parent[last] = [];
      if (!Array.isArray(parent[last])) fail(`${last} is not a list of tables`);
      current = Object.create(null);
      parent[last].push(current);
    } else if (take(/\[/y)) {
      const parts = keyPath();
      if (!take(/\]/y)) fail('] is expected');
      endOfLine();
      current = tableAt(root, parts);
      if (declared.has(current)) fail(`the table ${parts.join('.')} is there two times`);
      declared.add(current);
    } else {
      const parts = keyPath();
      if (!take(/=/y)) fail('= is expected');
      space();
      assign(current, parts, value());
      endOfLine();
    }
  }
}

/** Walk the keys of a table: a handler gets its value, `true` is known other data, and any other key is unknown. */
function walkKeys(table, at, handlers) {
  if (table === undefined) return [];
  if (!isTable(table)) return unknownLeaves(table, at);
  return Object.entries(table).flatMap(([k, v]) => {
    const handle = Object.prototype.hasOwnProperty.call(handlers, k) ? handlers[k] : handlers['*'];
    if (handle === true) return [];
    return handle ? handle(v, at ? `${at}.${k}` : k, k) : unknownLeaves(v, at ? `${at}.${k}` : k);
  });
}
const meta = (...names) => Object.fromEntries(names.map((n) => [n, true]));

const list = (v, at) => (Array.isArray(v) ? v.map((x) => requirementOr(x, at)) : unknownLeaves(v, at));
const groups = (v, at) => walkKeys(v, at, { '*': list });
const forcedList = (v, at) => (Array.isArray(v) ? v.map((x) => {
  const r = typeof x === 'string' && requirement(x);
  return r ? forced(r.name, r.spec, [r.spec]) : unknown(`${at} = ${shown(x)}`);
}) : unknownLeaves(v, at));
const forcedTable = (v, at) => (isTable(v) ? Object.entries(v).map(([name, spec]) => forced(name, typeof spec === 'string' ? spec : shown(spec), textsIn(spec))) : unknownLeaves(v, at));
const sourcesOf = (v, at) => [].concat(v).map((x) => {
  const urls = textsIn(x).filter((t) => /[/\\]/.test(t));
  return sourceItem(urls.join(' ') || `${at} ${shown(x)}`, urls.length ? urls : [shown(x)]);
});

/**
 * A dependency written as a TOML value: a version string, or a table. `registry` names the keys that change no source;
 * `elsewhere` the keys that give another source. A table with any other key is unknown.
 */
function tableDep(name, value, at, { registry, elsewhere, python = false }) {
  const more = { key: python ? pyKey(name) : name.toLowerCase(), python };
  if (typeof value === 'string') return [dep(name, value, plainOther(value) ? '' : sourceIdentity(value), { ...more, state: value })];
  if (Array.isArray(value)) return value.flatMap((v) => tableDep(name, v, at, { registry, elsewhere, python }));
  if (!isTable(value)) return unknownLeaves(value, at);
  const keys = Object.keys(value);
  if (keys.some((k) => !registry.includes(k) && !elsewhere.includes(k))) return [unknown(`${at} = ${shown(value)}`)];
  const from = keys.filter((k) => elsewhere.includes(k) && !/^(branch|tag|rev|ref)$/.test(k));
  const version = typeof value.version === 'string' ? value.version : '';
  if (from.length === 0) {
    if (version && !plainOther(version)) return [dep(name, version, sourceIdentity(version), { ...more, state: version })];
    return [dep(name, version, '', more)];
  }
  // `subdirectory` and `develop` say how a source is used, not where it is: they are what to state only when alone.
  const places = from.filter((k) => !/^(subdirectory|develop)$/.test(k));
  // Alone, such a value can be `true`, which any plan can hold: the plan then states the key with its value.
  const states = places.length > 0 ? places.map((k) => String(value[k])) : from.map((k) => `${k} = ${value[k]}`);
  return [dep(name, keys.sort().map((k) => `${k}=${value[k]}`).join(' '), from.map((k) => `${k}:${value[k]}`).join(' '), { ...more, states })];
}
const depTable = (options) => (v, at) => walkKeys(v, at, { '*': (value, where, name) => tableDep(name, value, where, options) });

const POETRY = { registry: ['version', 'extras', 'optional', 'python', 'markers', 'platform', 'allow-prereleases', 'allows-prereleases'], elsewhere: ['git', 'url', 'path', 'file', 'source', 'branch', 'tag', 'rev', 'subdirectory', 'develop'], python: true };
const poetryDeps = (v, at) => walkKeys(v, at, { python: true, '*': (value, where, name) => tableDep(name, value, where, POETRY) });

/** Under `tool.hatch`, each list named for dependencies is one; the rest of the known tables is other data. */
function hatch(v, at) {
  if (!isTable(v)) return unknownLeaves(v, at);
  return Object.entries(v).flatMap(([k, x]) => {
    if (/dependencies$/.test(k)) return list(x, `${at}.${k}`);
    if (isTable(x)) return hatch(x, `${at}.${k}`);
    return /source|index|registry|url|git|requires/i.test(k) ? unknownLeaves(x, `${at}.${k}`) : scriptItems({ [k]: x }, at);
  });
}

const TOOL_META = meta('ruff', 'black', 'isort', 'mypy', 'pytest', 'coverage', 'pylint', 'pyright', 'basedpyright', 'flake8', 'bandit', 'pydocstyle', 'pycodestyle', 'autopep8', 'towncrier', 'commitizen', 'bumpversion', 'codespell');
const TOOLS = {
  ...TOOL_META,
  poetry: (v, at) => walkKeys(v, at, {
    ...meta('name', 'version', 'description', 'authors', 'maintainers', 'license', 'readme', 'homepage', 'repository', 'documentation', 'keywords', 'classifiers', 'packages', 'include', 'exclude', 'scripts', 'urls', 'extras', 'package-mode'),
    dependencies: poetryDeps,
    'dev-dependencies': poetryDeps,
    group: (g, where) => walkKeys(g, where, { '*': (one, path) => walkKeys(one, path, { optional: true, dependencies: poetryDeps }) }),
    source: sourcesOf,
  }),
  uv: (v, at) => walkKeys(v, at, {
    ...meta('package', 'managed', 'default-groups', 'required-version', 'python-preference', 'workspace'),
    'dev-dependencies': list,
    'override-dependencies': forcedList,
    'constraint-dependencies': forcedList,
    sources: (s, where) => walkKeys(s, where, { '*': (x, path) => sourceTable(x, path) }),
    index: sourcesOf,
    'index-url': sourcesOf,
    'extra-index-url': sourcesOf,
    'find-links': sourcesOf,
  }),
  pdm: (v, at) => walkKeys(v, at, {
    ...meta('version', 'build', 'distribution'),
    scripts: (s, where) => scriptItems(s, where),
    'dev-dependencies': groups,
    source: sourcesOf,
    resolution: (r, where) => walkKeys(r, where, { overrides: forcedTable }),
  }),
  hatch: (v, at) => walkKeys(v, at, { version: hatch, build: hatch, envs: hatch, metadata: hatch, publish: hatch }),
  setuptools: (v, at) => walkKeys(v, at, {
    ...meta('packages', 'package-data', 'py-modules', 'package-dir', 'include-package-data', 'exclude-package-data', 'zip-safe', 'data-files'),
    dynamic: (d, where) => walkKeys(d, where, meta('version', 'readme', 'description', 'entry-points')),
  }),
};
const sourceTable = (v, at) => {
  const states = textsIn(v);
  return [sourceItem(`${at} ${shown(v)}`, states.length ? states : [shown(v)])];
};

function pyproject(text) {
  return walkKeys(parseToml(text), '', {
    project: (v, at) => walkKeys(v, at, {
      ...meta('name', 'version', 'description', 'readme', 'requires-python', 'license', 'license-files', 'authors', 'maintainers', 'keywords', 'classifiers', 'urls', 'scripts', 'gui-scripts', 'entry-points'),
      dependencies: list,
      'optional-dependencies': groups,
      dynamic: (d, where) => ([].concat(d).some((x) => /dependencies/.test(String(x))) ? [unknown(`${where} = ${shown(d)}`)] : []),
    }),
    'dependency-groups': (v, at) => walkKeys(v, at, {
      '*': (g, where) => (Array.isArray(g) ? g.filter((x) => !(isTable(x) && Object.keys(x).join() === 'include-group')).map((x) => requirementOr(x, where)) : unknownLeaves(g, where)),
    }),
    'build-system': (v, at) => walkKeys(v, at, { requires: list, 'build-backend': true }),
    tool: (v, at) => walkKeys(v, at, TOOLS),
  });
}

const PIP = { registry: ['version', 'extras', 'markers', 'sys_platform', 'python_version', 'python_full_version', 'platform_machine', 'platform_system', 'os_name', 'implementation_name'], elsewhere: ['git', 'path', 'file', 'ref', 'editable', 'index', 'subdirectory'], python: true };
function pipfile(text) {
  return walkKeys(parseToml(text), '', {
    source: sourcesOf,
    requires: true,
    pipenv: true,
    scripts: (v, at) => scriptItems(v, at),
    // Every other table is a category of packages.
    '*': (v, at) => (isTable(v) ? depTable(PIP)(v, at) : unknownLeaves(v, at)),
  });
}

const CRATE = { registry: ['version', 'features', 'default-features', 'default_features', 'optional', 'workspace', 'public'], elsewhere: ['git', 'path', 'registry', 'registry-index', 'package', 'branch', 'tag', 'rev'] };
const CRATE_TABLES = { dependencies: depTable(CRATE), 'dev-dependencies': depTable(CRATE), 'build-dependencies': depTable(CRATE), dev_dependencies: depTable(CRATE), build_dependencies: depTable(CRATE) };
const patched = (v, at) => walkKeys(v, at, { '*': (x, where) => forcedTable(x, where) });
function cargo(text) {
  return walkKeys(parseToml(text), '', {
    ...meta('package', 'lib', 'bin', 'features', 'profile', 'lints', 'badges', 'test', 'example', 'bench'),
    ...CRATE_TABLES,
    target: (v, at) => walkKeys(v, at, { '*': (x, where) => walkKeys(x, where, CRATE_TABLES) }),
    workspace: (v, at) => walkKeys(v, at, { ...meta('members', 'exclude', 'resolver', 'package', 'lints', 'metadata', 'default-members'), ...CRATE_TABLES }),
    patch: patched,
    replace: forcedTable,
  });
}

// ---- XML: pom.xml, *.csproj, packages.config ----

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&([^;&\s]*);/g, (m, name) => {
  if (name in XML_ENTITIES) return XML_ENTITIES[name];
  const n = /^#(x?)([0-9A-Fa-f]+)$/.exec(name);
  return n ? String.fromCodePoint(parseInt(n[2], n[1] ? 16 : 10)) : giveUp(`the entity ${m}`);
});
const localName = (name) => name.replace(/^[^:]*:/, '');

function parseXml(source) {
  const text = source.replace(/\r\n/g, '\n');
  let at = 0;
  const stack = [{ name: '', attrs: {}, children: [], text: '' }];
  const fail = (why) => broken(`it is not valid XML (line ${text.slice(0, at).split('\n').length}): ${why}`);
  const skipTo = (end) => {
    const found = text.indexOf(end, at);
    if (found === -1) fail(`${end} is missing`);
    const inside = text.slice(at, found);
    at = found + end.length;
    return inside;
  };
  const addText = (s) => {
    if (stack.length === 1 && s.trim()) fail('text outside the root element');
    stack[stack.length - 1].text += s;
  };
  while (at < text.length) {
    if (text.startsWith('<!--', at)) {
      at += 4;
      skipTo('-->');
    } else if (text.startsWith('<![CDATA[', at)) {
      at += 9;
      addText(skipTo(']]>'));
    } else if (text.startsWith('<?', at)) skipTo('?>');
    else if (text.startsWith('<!', at)) {
      if (/\[/.test(skipTo('>'))) giveUp('a document type with its own definitions');
    } else if (text.startsWith('</', at)) {
      at += 2;
      const name = skipTo('>').trim();
      const node = stack.pop();
      if (stack.length === 0 || node.full !== name) fail(`</${name}> closes no element`);
    } else if (text[at] === '<') {
      const open = /<([^\s/>"'=<]+)/y;
      open.lastIndex = at;
      const m = open.exec(text);
      if (!m) fail('< begins no element');
      at = open.lastIndex;
      const attrs = {};
      const attr = /\s+([^\s=/>"'<]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
      for (;;) {
        attr.lastIndex = at;
        const a = attr.exec(text);
        if (!a) break;
        at = attr.lastIndex;
        attrs[a[1]] = decode(a[2] === undefined ? a[3] : a[2]);
      }
      const end = /\s*(\/?)>/y;
      end.lastIndex = at;
      const closed = end.exec(text);
      if (!closed) fail(`the element ${m[1]} is not closed`);
      at = end.lastIndex;
      const node = { full: m[1], name: localName(m[1]), attrs, children: [], text: '' };
      if (stack.length === 1 && stack[0].children.length > 0) fail('a second root element');
      stack[stack.length - 1].children.push(node);
      if (!closed[1]) stack.push(node);
    } else {
      const next = text.indexOf('<', at);
      const end = next === -1 ? text.length : next;
      addText(decode(text.slice(at, end)));
      at = end;
    }
  }
  if (stack.length !== 1 || stack[0].children.length !== 1) fail(stack.length > 1 ? `the element ${stack[stack.length - 1].full} is not closed` : 'there is no root element');
  return stack[0].children[0];
}

const rootOf = (text, name) => {
  const root = parseXml(text);
  return root.name === name ? root : giveUp(`its root element is ${root.name}, not ${name}`);
};
const childOf = (node, name) => node.children.find((c) => c.name === name);
const childText = (node, name) => (childOf(node, name) ? childOf(node, name).text.trim() : '');
const written = (node) => `<${node.name}${Object.entries(node.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${node.children.map(written).join('')}${node.text.trim()}</${node.name}>`;

const POM_META = ['url', 'scm', 'organization', 'licenses', 'developers', 'contributors', 'issueManagement', 'ciManagement', 'mailingLists', 'distributionManagement', 'name', 'description', 'inceptionYear', 'properties'];
const COORDINATE = /^[A-Za-z0-9_.-]+(:[A-Za-z0-9_.${}-]+){1,4}$|:\/\//;
const NAMESPACE_ATTRIBUTE = /^(xmlns(:.*)?|xsi:.*)$/;

function pom(text) {
  const root = rootOf(text, 'project');
  const properties = new Map([['project.groupId', childText(root, 'groupId')]]);
  (function gather(node) {
    if (node.name === 'properties') for (const p of node.children) properties.set(p.name, `${properties.has(p.name) ? `${properties.get(p.name)} ` : ''}${p.text.trim()}`);
    else node.children.forEach(gather);
  })(root);
  const resolve = (s) => s.replace(/\$\{([^}]+)\}/g, (m, name) => properties.get(name) || m);
  const items = [];
  (function walk(node, trail) {
    for (const c of node.children) {
      const path = [...trail, c.name];
      if (c.name === 'exclusion') continue;
      if (childOf(c, 'artifactId')) {
        const group = resolve(childText(c, 'groupId')) || (/^(plugin|extension)$/.test(c.name) ? 'org.apache.maven.plugins' : '');
        const name = `${group}:${resolve(childText(c, 'artifactId'))}`;
        const version = resolve(childText(c, 'version'));
        const system = childText(c, 'systemPath') || (childText(c, 'scope') === 'system' ? 'system' : '');
        const managed = trail.includes('dependencyManagement');
        if (name.includes('${')) items.push(unknown(`computed ${c.name} ${name}`));
        else items.push(dep(name, version, system ? `system:${system}` : '', { key: `${managed ? 'managed:' : ''}${name.toLowerCase()}`, state: system, forces: managed }));
        walk({ children: c.children.filter((x) => !['groupId', 'artifactId', 'version', 'systemPath', 'scope', 'type', 'classifier', 'optional', 'relativePath'].includes(x.name)) }, path);
      } else if (/^(dependency|plugin|extension|parent)$/.test(c.name)) {
        // A package with no artifactId of its own: a form this reader cannot name.
        items.push(unknown(written(c)));
      } else if (/^(repository|pluginRepository|snapshotRepository)$/.test(c.name) && !trail.includes('distributionManagement') && childOf(c, 'url')) {
        const url = resolve(childText(c, 'url'));
        items.push(url.includes('${') ? unknown(`computed repository ${url}`) : sourceItem(url, [url]));
      } else if (!POM_META.includes(c.name)) {
        for (const [k, v] of Object.entries(c.attrs)) if (!NAMESPACE_ATTRIBUTE.test(k) && COORDINATE.test(v)) items.push(unknown(`${path.join('/')} ${k}="${v}"`));
        if (c.children.length === 0 && COORDINATE.test(c.text.trim())) items.push(unknown(`${path.join('/')} = ${c.text.trim()}`));
        walk(c, path);
      }
    }
  })(root, []);
  return items;
}

const COMPUTED = /\$\(|@\(|%\(|[*;]/;
const MSBUILD_PACKAGES = ['PackageReference', 'PackageVersion', 'PackageDownload', 'GlobalPackageReference', 'DotNetCliToolReference', 'FrameworkReference', 'ProjectReference', 'Reference'];
const MSBUILD_ITEMS = ['Compile', 'Content', 'None', 'EmbeddedResource', 'Folder', 'InternalsVisibleTo', 'Using', 'AssemblyAttribute', 'Page', 'ApplicationDefinition', 'Resource', 'AdditionalFiles', 'SupportedPlatform', 'AssemblyMetadata', 'TrimmerRootAssembly'];
// MSBuild reads the name of a property in any case.
const RESTORE_SOURCE = /^(Restore\w*Sources?|RestoreAdditionalProject\w+|RestoreConfigFile|RestoreFallbackFolders)$/i;
const RUNS_CODE = /^(DirectoryPackagesPropsPath|CustomBefore\w+|CustomAfter\w+|PreBuildEvent|PostBuildEvent|RunPostBuildEvent)$/i;

function csproj(text) {
  const root = rootOf(text, 'Project');
  const items = [];
  const properties = [];
  let computed = false;
  const sdk = (value) => {
    for (const name of String(value || '').split(';').filter(Boolean)) items.push(dep(`sdk:${name.split('/')[0]}`, name.split('/')[1] || ''));
  };
  sdk(root.attrs.Sdk);
  (function walk(node) {
    for (const group of node.children) {
      if (group.name === 'PropertyGroup') {
        for (const p of group.children) {
          const value = p.text.trim();
          properties.push(`${p.name} = ${value}`);
          if (RESTORE_SOURCE.test(p.name)) for (const one of value.split(';').map((x) => x.trim()).filter((x) => x && !/^\$\(\w+\)$/.test(x))) items.push(sourceItem(one, [one]));
          else if (RUNS_CODE.test(p.name) || p.children.length > 0) items.push(unknown(written(p)));
        }
      } else if (group.name === 'ItemGroup') {
        for (const item of group.children) {
          const name = item.attrs.Include || item.attrs.Update;
          if (!MSBUILD_PACKAGES.includes(item.name)) {
            if (!MSBUILD_ITEMS.includes(item.name)) items.push(unknown(written(item)));
          } else if (!name) {
            if (!item.attrs.Remove) items.push(unknown(written(item)));
          } else if (COMPUTED.test(name)) {
            computed = true;
            items.push(unknown(written(item)));
          } else {
            const version = item.attrs.Version || item.attrs.VersionOverride || childText(item, 'Version');
            const local = childText(item, 'HintPath');
            const kind = item.name === 'ProjectReference' ? 'project:' : item.name === 'Reference' ? 'reference:' : '';
            items.push(dep(`${kind}${name}`, version, local ? `path:${local}` : '', { state: local }));
          }
        }
      } else if (group.name === 'Sdk' && group.attrs.Name) sdk(group.attrs.Name);
      else if (['Choose', 'When', 'Otherwise'].includes(group.name)) walk(group);
      else if (group.name !== 'ProjectExtensions') items.push(unknown(written(group)));
    }
  })(root);
  // A computed name reads a property, so with one any changed property can change a package.
  if (computed) items.push(...properties.map(unknown));
  return items;
}

function packagesConfig(text) {
  const root = rootOf(text, 'packages');
  return [
    ...(root.text.trim() ? [unknown(root.text.trim())] : []),
    ...root.children.map((c) => (c.name === 'package' && c.attrs.id && c.children.length === 0 ? dep(c.attrs.id, c.attrs.version || '') : unknown(written(c)))),
  ];
}

// ---- setup.cfg ----

const CFG_META_SECTIONS = /^(metadata|options\.(packages\.find|packages\.find_namespace|package_data|data_files|entry_points|exclude_package_data)|bdist_wheel|egg_info|sdist|flake8|isort|mypy(-.*)?|tool:(pytest|isort)|coverage:.*|pylint.*|pycodestyle|codespell)$/;
const CFG_META_OPTIONS = ['packages', 'python_requires', 'zip_safe', 'include_package_data', 'package_dir', 'py_modules', 'scripts', 'namespace_packages', 'entry_points', 'test_suite', 'package_data', 'data_files'];

function setupCfg(text) {
  const entries = [];
  let section = '';
  let entry = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^[#;]/.test(line)) continue;
    const indent = /^\s*/.exec(raw)[0].length;
    if (entry && indent > entry.indent) {
      entry.values.push(line);
      continue;
    }
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1];
      entry = null;
      continue;
    }
    const key = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(line);
    if (!key || !section) return giveUp(`the line ${JSON.stringify(line)}`);
    entry = { section, key: key[1].toLowerCase(), indent, values: key[2] ? [key[2]] : [] };
    entries.push(entry);
  }
  return entries.flatMap((e) => {
    const at = `[${e.section}] ${e.key}`;
    const lines = () => e.values.map((v) => (v.includes('%(') ? null : requirement(v)) || unknown(v));
    if (e.section === 'options') {
      if (['install_requires', 'setup_requires', 'tests_require'].includes(e.key)) return lines();
      if (e.key === 'dependency_links') return e.values.map((v) => sourceItem(v, [v]));
      return CFG_META_OPTIONS.includes(e.key) ? [] : e.values.map((v) => unknown(`${at} = ${v}`));
    }
    if (e.section === 'options.extras_require') return lines();
    return CFG_META_SECTIONS.test(e.section) ? [] : e.values.map((v) => unknown(`${at} = ${v}`));
  });
}

// ---- Gemfile ----

const RUBY_STRING = `(?:'[^'\\\\]*'|"(?:[^"\\\\#]|#(?!\\{))*")`;
const RUBY_ATOM = `(?:${RUBY_STRING}|:\\w+|true|false|nil|%i\\[[\\w\\s]*\\])`;
const RUBY_LITERAL = new RegExp(`^(?:${RUBY_ATOM}|\\[\\s*(?:${RUBY_ATOM}\\s*(?:,\\s*${RUBY_ATOM}\\s*)*)?,?\\s*\\])$`);
const IS_STRING = new RegExp(`^${RUBY_STRING}$`);
const GEM_FROM = ['git', 'github', 'path', 'source', 'gist', 'bitbucket'];
const GEM_OPTIONS = ['require', 'group', 'groups', 'platform', 'platforms', 'force_ruby_platform', 'install_if', 'glob', 'submodules', 'branch', 'ref', 'tag'];
const unquote = (s) => s.slice(1, -1);

/** A line without its comment. A quote that is not closed on the line can hide any line below it. */
function withoutComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '#') return line.slice(0, i);
  }
  return quote ? giveUp('a quote that is not closed on its line') : line;
}

/** The arguments of a call, split at the commas that are in no string and no list. */
function arguments_(text) {
  const out = [''];
  let quote = '';
  let depth = 0;
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(' || c === '{') depth++;
    else if (c === ']' || c === ')' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push('');
      continue;
    }
    out[out.length - 1] += c;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

function gem(statement, blocks) {
  const call = /^gem(?:\s+|\s*\(\s*)(.*?)\)?$/.exec(statement);
  const [first, ...rest] = call ? arguments_(call[1]) : [];
  if (!first || !IS_STRING.test(first)) return unknown(statement);
  const versions = [];
  const from = blocks.filter((b) => b.source).map((b) => b.source);
  const sources = [...from];
  for (const arg of rest) {
    if (IS_STRING.test(arg)) {
      versions.push(unquote(arg));
      continue;
    }
    const option = /^(?:(\w+):|:(\w+)\s*=>)\s*(.*)$/.exec(arg);
    const key = option && (option[1] || option[2]);
    if (!option || ![...GEM_FROM, ...GEM_OPTIONS].includes(key) || !RUBY_LITERAL.test(option[3])) return unknown(statement);
    if (GEM_FROM.includes(key)) {
      from.push(`${key}:${option[3].replace(/^["':]|["']$/g, '')}`);
      sources.push(option[3].replace(/^["':]|["']$/g, ''));
    }
  }
  const name = unquote(first);
  return { ...dep(name, versions.join(', '), from.join(' ')), states: sources.map((s) => s.replace(/^\w+:(?!\/\/)/, '')) };
}

function gemfile(text) {
  if (/^(=begin|__END__)/m.test(text) || /<<[~-]?["']?[A-Z_]/.test(text)) return giveUp('a block comment, an end mark or a text of several lines');
  const items = [];
  const blocks = [];
  let pending = '';
  for (const raw of text.split(/\r?\n/)) {
    const part = withoutComment(raw).trim();
    if (!part) continue;
    if (/[,\\(]$/.test(part)) {
      pending += `${part.replace(/\\$/, '')} `;
      continue;
    }
    const line = `${pending}${part}`.replace(/\s+/g, ' ');
    pending = '';
    if (line === 'end') {
      if (!blocks.pop()) return giveUp('an `end` with no block');
      continue;
    }
    const sourceBlock = new RegExp(`^(source|git|path) (${RUBY_STRING})(?:, \\w+: ${RUBY_ATOM})* do$`).exec(line);
    if (sourceBlock) {
      const url = unquote(sourceBlock[2]);
      items.push(sourceItem(`${sourceBlock[1]} ${url}`, [url]));
      blocks.push({ source: url });
    } else if (/(\bdo( \|[^|]*\|)?$)|^(if|unless|case|while|until|def|begin|class|module)\b/.test(line)) {
      // The block is known only when each of its arguments is a written value: any other one is code that Bundler runs.
      const opened = /^(?:group|platforms?|install_if) (.*) do$/.exec(line);
      const known = Boolean(opened) && arguments_(opened[1]).every((a) => RUBY_LITERAL.test(a.replace(/^(?:\w+:|:\w+\s*=>)\s*/, '')));
      if (!known) items.push(unknown(line));
      blocks.push(known ? {} : { code: line });
    } else if (new RegExp(`^source ${RUBY_STRING}$`).test(line)) items.push(sourceItem(`source ${unquote(line.slice(7))}`, [unquote(line.slice(7))]));
    else {
      const found = /^gem\b/.test(line) ? gem(line, blocks)
        : new RegExp(`^plugin ${RUBY_STRING}$`).test(line) ? dep(`plugin:${unquote(line.slice(7))}`)
          : new RegExp(`^ruby (file: )?${RUBY_STRING}(, \\w+: ${RUBY_ATOM})*$`).test(line) ? null : unknown(line);
      // An unread line is another line when the code around it changes.
      if (found) items.push(found.type === 'unknown' ? unknown([...blocks.map((b) => b.code).filter(Boolean), found.text].join(' > ')) : found);
    }
  }
  return blocks.length || pending ? giveUp('a block or a call that is not closed') : items;
}

// ---- build.gradle and build.gradle.kts: program code, so only the usual forms are known ----

/** The statements of a script, each with the openers of the blocks around it. */
function gradleStatements(text) {
  const out = [];
  const stack = [];
  let current = '';
  let parens = 0;
  const flush = () => {
    const statement = current.replace(/\s+/g, ' ').replace(/([([]) /g, '$1').replace(/ ([)\]])/g, '$1').trim();
    current = '';
    return statement;
  };
  const emit = (opens) => {
    const statement = flush();
    if (statement || opens) out.push({ statement, blocks: [...stack], opens });
    return statement;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      i--;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return giveUp('a comment that is not closed');
      i = end + 1;
      current += ' ';
    } else if (c === '/') return giveUp('a slash outside a string and a comment');
    else if (c === '"' || c === "'") {
      if (text[i + 1] === c && text[i + 2] === c) return giveUp('a string of several lines');
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (text[j] !== c) return giveUp('a string that is not closed');
      current += text.slice(i, j + 1);
      i = j;
    } else if (c === '`') {
      const end = text.indexOf('`', i + 1);
      if (end === -1) return giveUp('a name that is not closed');
      current += text.slice(i, end + 1);
      i = end;
    } else if (c === '(' || c === '[') {
      parens++;
      current += c;
    } else if (c === ')' || c === ']') {
      parens--;
      current += c;
    } else if (parens === 0 && c === '{') stack.push(emit(true));
    else if (parens === 0 && c === '}') {
      emit(false);
      if (stack.pop() === undefined) return giveUp('a brace that closes no block');
    } else if (parens === 0 && (c === ';' || (c === '\n' && !/[,=+.]\s*$/.test(current)))) emit(false);
    else current += c === '\n' || c === '\r' || c === '\t' ? ' ' : c;
  }
  emit(false);
  return stack.length || parens ? giveUp('a block that is not closed') : out;
}

const GS = `(?:'([^'\\\\]*)'|"([^"\\\\]*)")`;
const gradle_ = (source) => new RegExp(source.replace(/STR/g, GS));
const stringOf = (m, i) => (m[i] === undefined ? m[i + 1] : m[i]);
const GRADLE_CONFIGURATION = /^(\w*[iI]mplementation|\w*[aA]pi|\w*[cC]ompileOnly|\w*[rR]untimeOnly|\w*[cC]ompile|\w*[rR]untime|classpath|\w*[aA]nnotationProcessor|kapt\w*|ksp\w*|developmentOnly|coreLibraryDesugaring|lintChecks|detektPlugins)(?: |(?=\())(.*)$/;
const GRADLE_BLOCKS = ['dependencies', 'repositories', 'plugins', 'buildscript', 'allprojects', 'subprojects', 'pluginManagement', 'dependencyResolutionManagement', 'java', 'android', 'defaultConfig', 'buildTypes', 'release', 'debug', 'test'];
const GRADLE_META = [
  gradle_('^(group|version|description|rootProject\\.name|namespace|applicationId|mainClass|mainClassName|versionName)(?: ?= ?| )(?:\'[^\'$\\\\]*\'|"[^"$\\\\]*")$'),
  /^(sourceCompatibility|targetCompatibility)(?: ?= ?| )(?:'[\w.]+'|"[\w.]+"|[\d.]+|JavaVersion\.\w+)$/,
  /^(?:(?:def|val|var) |ext\.)?\w*[vV]ersion\w*(?:: ?String)? ?= ?(?:'[\w.+-]+'|"[\w.+-]+")$/,
  /^(versionCode|compileSdk|compileSdkVersion|minSdk|minSdkVersion|targetSdk|targetSdkVersion)(?: ?= ?| )\d+$/,
  /^useJUnitPlatform\(\)$/,
];

/** A package written as `group:name:version`. A computed group or name is not read. */
function coordinate(text) {
  const [group, name, ...rest] = text.split(':');
  if (!group || !name || group.includes('$') || name.includes('$') || /[\s/\\]/.test(`${group}${name}`)) return null;
  return dep(`${group}:${name}`, rest.join(':'));
}

function gradleDependency(statement) {
  const m = GRADLE_CONFIGURATION.exec(statement);
  if (!m) return null;
  let arg = m[2].trim();
  if (arg.startsWith('(') && arg.endsWith(')')) arg = arg.slice(1, -1).trim();
  let found;
  if ((found = gradle_('^STR$').exec(arg))) return coordinate(stringOf(found, 1));
  if ((found = gradle_('^(platform|enforcedPlatform)\\(STR\\)$').exec(arg))) {
    const one = coordinate(stringOf(found, 2));
    return one && { ...one, forces: found[1] === 'enforcedPlatform' };
  }
  if ((found = gradle_('^project\\((?:path ?[:=] ?)?STR\\)$').exec(arg))) return dep(`project${stringOf(found, 1)}`);
  if ((found = gradle_('^kotlin\\(STR\\)$').exec(arg))) return dep(`kotlin:${stringOf(found, 1)}`);
  if (/^libs(\.\w+)+$/.test(arg)) return dep(arg);
  if ((found = gradle_('^group ?[:=] ?STR, ?name ?[:=] ?STR(?:, ?version ?[:=] ?STR)?$').exec(arg))) {
    const one = coordinate(`${stringOf(found, 1)}:${stringOf(found, 3)}`);
    return one && { ...one, spec: stringOf(found, 5) || '' };
  }
  return null;
}

function gradlePlugin(statement) {
  let found;
  if ((found = gradle_('^(id|kotlin)(?: |\\()STR\\)?(?: version(?: |\\()STR\\)?)?(?: apply (?:true|false))?$').exec(statement))) return dep(`plugin:${found[1] === 'kotlin' ? 'kotlin.' : ''}${stringOf(found, 2)}`, stringOf(found, 4) || '');
  if (/^(`[\w-]+`|[a-z][\w-]*)$/.test(statement)) return dep(`plugin:${statement.replace(/`/g, '')}`);
  if ((found = /^alias\((libs(\.\w+)+)\)$/.exec(statement))) return dep(`plugin:${found[1]}`);
  return null;
}

// A double-quoted string runs what stands in `${...}`: only a plain name there is a written value.
const GRADLE_STRING = /'(?:[^'\\]|\\.)*'|"((?:[^"\\]|\\.)*)"/g;
const runsCode = (statement) => [...statement.matchAll(GRADLE_STRING)].some((m) => /\$\{(?!\w+(?:\.\w+)*\})/.test(m[1] || ''));
// What takes packages away from one dependency, with written values only.
const GRADLE_EXCLUDE = gradle_('^exclude(?: |\\()(?:(?:group|module) ?[:=] ?(?:STR)(?:, ?(?=\\w)|(?=\\)?$)))+\\)?$');
const GRADLE_TRANSITIVE = /^(?:transitive|isTransitive)(?: ?= ?| )(?:true|false)$/;

function gradle(text) {
  return gradleStatements(text).flatMap(({ statement, blocks, opens }) => {
    const top = blocks[blocks.length - 1] || '';
    const inRepositories = blocks.includes('repositories');
    const unread = () => [unknown(`${blocks.length ? `${blocks.join(' > ')} > ` : ''}${statement}${opens ? ' {' : ''}`)];
    if (runsCode(statement)) return unread();
    if (top === 'dependencies') {
      if (GRADLE_EXCLUDE.test(statement)) return [];
      const found = gradleDependency(statement);
      return found ? [found] : unread();
    }
    if (blocks.includes('dependencies')) return GRADLE_EXCLUDE.test(statement) || GRADLE_TRANSITIVE.test(statement) ? [] : unread();
    if (opens) return GRADLE_BLOCKS.includes(statement) || (top === 'repositories' && /^(maven|ivy)$/.test(statement)) ? [] : unread();
    if (top === 'plugins') {
      const found = gradlePlugin(statement);
      return found ? [found] : unread();
    }
    let found;
    if (top === 'repositories') {
      if ((found = /^(mavenCentral|google|gradlePluginPortal|mavenLocal|jcenter)\(\)$/.exec(statement))) return [sourceItem(found[1], [found[1]])];
      if ((found = gradle_('^(?:maven|ivy)\\((?:url ?= ?)?(?:uri\\()?STR\\)?\\)$').exec(statement))) return [sourceItem(stringOf(found, 1), [stringOf(found, 1)])];
      return unread();
    }
    if (inRepositories) {
      if ((found = gradle_('^(?:url|setUrl)(?: ?= ?| |)\\(?(?:uri\\()?STR\\)*$').exec(statement))) return [sourceItem(stringOf(found, 1), [stringOf(found, 1)])];
      return gradle_('^name(?: ?= ?| )STR$').test(statement) ? [] : unread();
    }
    if ((found = gradle_('^apply ?\\(?plugin ?[:=] ?STR\\)?$').exec(statement))) return [dep(`plugin:${stringOf(found, 1)}`)];
    return GRADLE_META.some((re) => re.test(statement)) ? [] : unread();
  });
}

// ---- the comparison ----

const READERS = [
  [/(^|\/)package\.json$/i, packageJson],
  [/(^|\/)composer\.json$/i, composerJson],
  [/(^|\/)requirements[^/]*\.txt$/i, requirements],
  [/(^|\/)go\.mod$/i, goMod],
  [/(^|\/)pyproject\.toml$/i, pyproject],
  [/(^|\/)Pipfile$/i, pipfile],
  [/(^|\/)Cargo\.toml$/i, cargo],
  [/(^|\/)pom\.xml$/i, pom],
  [/\.csproj$/i, csproj],
  [/(^|\/)packages\.config$/i, packagesConfig],
  [/(^|\/)setup\.cfg$/i, setupCfg],
  [/(^|\/)Gemfile$/i, gemfile],
  [/(^|\/)build\.gradle(\.kts)?$/i, gradle],
];

/** `{ items }`, `{ broken: why }` or `{ unreadable: why }`. `setup.py` and any other program has no reader. */
function read(file, text) {
  const found = READERS.find(([re]) => re.test(file));
  if (!found) return { unreadable: 'it is program code' };
  try {
    return { items: found[1](String(text).replace(/^﻿/, '')) };
  } catch (err) {
    if (err instanceof Broken) return { broken: err.message };
    // A reader that fails on a file proves nothing about it.
    return { unreadable: err.message };
  }
}

const short = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
/** A text for the user, with no password or token in it. */
const redact = (s) => String(s)
  .replace(/(\/\/)(?:[^/\s"'@]*:[^/\s"']*|[^/\s"'@]{20,})@/g, '$1***@')
  .replace(/((?:_auth\w*|token|password|passwd|secret|api[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',}<]+/gi, '$1***');
const clip = (s) => (s.length > 160 ? `${s.slice(0, 160)}...` : s);
const contentLines = (text) => String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** The one finding for parts that code cannot read. The mark of the content makes an acceptance cover exactly these. */
function unproven(name, why, lines) {
  const head = lines.slice(0, 3).map((l) => clip(redact(l))).join(' | ');
  return {
    risk: true,
    what: `changed the dependency manifest ${name} in a way the check cannot read${why ? ` (${why})` : ''}${head ? `: ${head}${lines.length > 3 ? ` and ${lines.length - 3} more` : ''}` : ''} (content ${short(lines.join('\n'))})`,
    approve: { lines: lines.filter((l) => !/^[\[\](){},;]+$/.test(l)) },
  };
}

/**
 * Why this change broke a manifest, or ''. A file that no earlier text could be read from was not broken by the change
 * (a template with placeholders): it is judged as a change that code cannot read, and nothing asks for a repair.
 */
function brokenByChange(file, before, after) {
  const why = read(file, after).broken;
  if (!why || (before.length > 0 && before.every((text) => read(file, text).broken))) return '';
  return why;
}

/**
 * What a change of one manifest did: `{ broken }`, or `{ findings: [{ risk, what, approve }] }`. `risk` is a new
 * package, source or forced version, or a change that cannot be proven free of one. `approve` is what the confirmed plan
 * has to state: each of `packages`, `states` and `lines`. `before` holds the texts the file was before: none for a new
 * file, several when manifests of its kind went away with it. `name` is the file as the findings name it.
 */
function compare(file, name, before, after, { strict = true } = {}) {
  const is = read(file, after);
  if (strict && brokenByChange(file, before, after)) return { broken: is.broken, findings: [] };
  if (before.includes(after)) return { findings: [] };
  if (!is.items) {
    const had = new Set(before.flatMap(contentLines));
    return { findings: [unproven(name, is.unreadable || is.broken, contentLines(after).filter((l) => !had.has(l)))] };
  }
  const old = before.flatMap((text) => read(file, text).items || []);
  const of = (items, type) => items.filter((x) => x.type === type);
  const findings = [];
  const forcedNow = [];
  for (const d of of(is.items, 'dep')) {
    const known = of(old, 'dep').filter((o) => o.key === d.key);
    if (known.some((o) => o.spec === d.spec && o.source === d.source)) continue;
    const label = `${d.name}${d.spec ? `@${d.spec}` : ''}`;
    if (known.length === 0 && d.forces) {
      forcedNow.push(forced(d.name, d.spec, d.spec ? [d.spec] : []));
      continue;
    }
    const newSource = Boolean(d.source) && !known.some((o) => o.source === d.source);
    // The user sees where a package comes from, also when its version text does not say it.
    const from = d.source && !label.includes(d.source) ? ` (from ${d.source})` : '';
    findings.push({
      risk: known.length === 0 || newSource,
      what: redact(`${known.length === 0 ? 'added' : 'changed'} dependency ${label} in ${name}${from}`),
      approve: { packages: [{ name: d.name, python: Boolean(d.python) }], states: d.states },
    });
  }
  for (const key of new Set(of(old, 'dep').map((d) => d.key))) {
    if (of(is.items, 'dep').some((d) => d.key === key)) continue;
    findings.push({ risk: false, what: `removed dependency ${of(old, 'dep').find((d) => d.key === key).name} from ${name}`, approve: null });
  }
  const sources = new Set(of(old, 'source').map((s) => s.value));
  for (const s of of(is.items, 'source')) {
    if (sources.has(s.value)) continue;
    sources.add(s.value);
    findings.push({ risk: true, what: redact(`added the package source ${s.value} in ${name}`), approve: { states: s.states } });
  }
  const was = new Set(of(old, 'forced').map((f) => `${f.name}\n${f.spec}`));
  forcedNow.push(...of(is.items, 'forced').filter((f) => !was.has(`${f.name}\n${f.spec}`)));
  if (forcedNow.length > 0) {
    const all = forcedNow.map((f) => `${f.name} to ${f.spec || 'no version'}`).join(', ');
    findings.push({
      risk: true,
      what: redact(`changed the overrides, resolutions or patches of ${name}: ${clip(redact(all))}${all.length > 160 ? ` (content ${short(all)})` : ''}`),
      approve: { packages: forcedNow.map((f) => ({ name: f.name, python: false })), states: forcedNow.flatMap((f) => f.states) },
    });
  }
  // An unknown part that is there more often than before is new.
  const count = new Map();
  for (const u of of(old, 'unknown')) count.set(u.text, (count.get(u.text) || 0) + 1);
  const fresh = of(is.items, 'unknown').filter((u) => {
    const left = count.get(u.text) || 0;
    count.set(u.text, left - 1);
    return left <= 0;
  });
  if (fresh.length > 0) {
    const added = contentLines(after).filter((l) => !before.flatMap(contentLines).includes(l));
    const finding = unproven(name, '', fresh.map((u) => u.text));
    // The plan can state the changed lines of the file in place of the reading of them.
    findings.push({ ...finding, approve: { lines: added.filter((l) => !/^[\[\](){},;]+$/.test(l)) } });
  }
  return { findings };
}

module.exports = { MANIFEST, brokenByChange, compare, read };
