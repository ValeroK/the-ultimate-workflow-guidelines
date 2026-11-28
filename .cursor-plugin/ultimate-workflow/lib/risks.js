'use strict';

// What the decisions check reads in a file besides a manifest (rules 16, 17 and 19 of memory/holds.md). Pure.

// ---- rule 17: sensitive files, and the two kinds that are only notes ----

// Automated workflows of the common CI services.
const WORKFLOWS = /(^|\/)\.github\/(workflows|actions)\/|(^|\/)(\.gitlab-ci\.yml|\.circleci\/config\.yml|azure-pipelines\.yml|Jenkinsfile|bitbucket-pipelines\.yml)$/;
const SETTINGS = /(^|\/)[^/]*(auth|security|permission|policy|cors|csp|iam|rbac|secret)[^/]*\.(json|ya?ml|toml|ini|conf|config)$/i;
// Package access settings and code approval rules.
const PROTECTED_NAMES = /(^|\/)(\.npmrc|\.yarnrc\.yml|pip\.conf|\.pypirc|NuGet\.config|\.cargo\/config(\.toml)?|CODEOWNERS)$/i;
const ENVIRONMENT = /(^|\/)\.env[^/]*$/i;
// Only a file whose whole name is one of these is an example.
const EXAMPLE_ENVIRONMENT = /(^|\/)\.env\.(example|sample|template)$/i;
const CONTAINER = /(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml)$/i;

/** 'sensitive', 'example environment', 'container', or ''. A sensitive file stays one in any folder. */
function classify(file) {
  if (WORKFLOWS.test(file) || SETTINGS.test(file) || PROTECTED_NAMES.test(file)) return 'sensitive';
  if (EXAMPLE_ENVIRONMENT.test(file)) return 'example environment';
  if (ENVIRONMENT.test(file)) return 'sensitive';
  return CONTAINER.test(file) ? 'container' : '';
}

// ---- rule 16: migrations and data removal ----

const MIGRATION = /(^|\/)(migrations?|db\/migrate|alembic)\//i;
const SCHEMA = /(^|\/)(migrations?|db\/migrate|alembic)\/|\.sql$|\.prisma$|(^|\/)schema\.(graphql|gql|json|ya?ml)$/i;
// The common forms only: SQL that removes data, and migration calls that drop or remove a table or column.
const REMOVAL = /\bdrop\s+(?:table|column|database|schema)\b|\btruncate(?:_?table)?\b|\bdelete\s+from\b|(?:\b|_)(?:drop|remove)_?(?:table|column|reference|join_?table|timestamps)s?(?:_?if_?exists)?\b|\bdropifexists\b|\bremovefield\b|\bdeletemodel\b/gi;

const spaces = (s) => s.replace(/[^\n]/g, ' ');

/** Each data removal of a text: where it begins, its words, and the statement it is in. */
function removalsIn(text) {
  const found = new Map();
  // Also with SQL and block comments blanked, so one between the two words hides nothing.
  for (const view of [text, text.replace(/\/\*[\s\S]*?\*\//g, spaces), text.replace(/--[^\n]*/g, spaces)]) {
    for (const m of view.matchAll(REMOVAL)) {
      const end = m.index + m[0].length;
      if (found.has(end)) continue;
      const from = text.lastIndexOf('\n', m.index) + 1;
      const semicolon = text.indexOf(';', end);
      const lineEnd = text.indexOf('\n', end);
      const to = semicolon !== -1 && semicolon - end < 300 ? semicolon + 1 : lineEnd === -1 ? text.length : lineEnd;
      found.set(end, { index: m.index, words: m[0].replace(/^_/, '').replace(/\s+/g, ' '), statement: text.slice(from, to).replace(/\s+/g, ' ').trim() });
    }
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

/** The data removals of `after` that `before` does not hold as often. */
function newRemovals(before, after) {
  const had = new Map();
  for (const r of removalsIn(before)) had.set(r.statement, (had.get(r.statement) || 0) + 1);
  return removalsIn(after).filter((r) => {
    const left = had.get(r.statement) || 0;
    had.set(r.statement, left - 1);
    return left <= 0;
  });
}

/**
 * The source with the content of strings and comments blanked, positions kept. Null when it cannot be told where they
 * end. `rules`: sticky patterns; `keep` is how much of each end of a match stays.
 */
function mask(source, rules) {
  let out = '';
  let at = 0;
  while (at < source.length) {
    let found = null;
    for (const rule of rules) {
      rule.re.lastIndex = at;
      const m = rule.re.exec(source);
      if (m) {
        found = { rule, text: m[0] };
        break;
      }
    }
    if (!found) {
      if (/["'`]/.test(source[at]) || source.startsWith('/*', at)) return null;
      out += source[at];
      at += 1;
      continue;
    }
    if (found.rule.unclear) return null;
    const keep = found.rule.keep || 0;
    out += found.text.slice(0, keep) + spaces(found.text.slice(keep, found.text.length - keep)) + (keep ? found.text.slice(-keep) : '');
    at += found.text.length;
  }
  return out;
}

const PYTHON = [
  { re: /#[^\n]*/y },
  { re: /"""(?:\\[\s\S]|(?!""")[\s\S])*"""|'''(?:\\[\s\S]|(?!''')[\s\S])*'''/y, keep: 3 },
  { re: /"""|'''/y, unclear: true },
  { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y, keep: 1 },
];
const RUBY = [
  { re: /^=begin|%[qQwWiI]?[[({<|]/my, unclear: true },
  // A text of several lines: everything up to its closing word.
  { re: /<<[~-]?(["']?)([A-Z_]+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2(?=\n|$)/y },
  { re: /<<[~-]?["']?[A-Z_]/y, unclear: true },
  { re: /#[^\n]*/y },
  { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y, keep: 1 },
];
const SCRIPT = [
  { re: /\/\/[^\n]*/y },
  { re: /\/\*[\s\S]*?\*\//y },
  { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y, keep: 1 },
  { re: /`(?:\\.|\$(?!\{)|[^`\\$])*`/y, keep: 1 },
];

/** The rollback functions of a text by indentation: Python and Ruby. */
function indentedRanges(masked, header, closing) {
  const lines = masked.split('\n');
  const starts = [];
  lines.reduce((at, line) => (starts.push(at), at + line.length + 1), 0);
  const ranges = [];
  for (let i = 0; i < lines.length; i++) {
    const m = header.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    let end = i + 1;
    while (end < lines.length && (!lines[end].trim() || /^\s*/.exec(lines[end])[0].length > indent)) end++;
    if (closing && !(end < lines.length && /^\s*/.exec(lines[end])[0].length === indent && lines[end].trim() === 'end')) return null;
    ranges.push([starts[i], end < lines.length ? starts[end] : masked.length]);
  }
  return ranges;
}

/** The position after the bracket that closes the one at `from`, or -1. */
function closeOf(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i]) && --depth === 0) return i + 1;
  }
  return -1;
}

const SCRIPT_HEADERS = [
  { re: /^[ \t]*(?:module\.)?exports\.down[ \t]*=\s*/gm, depth: 0 },
  { re: /^[ \t]*(?:export[ \t]+)?(?:async[ \t]+)?function[ \t]+down\b\s*/gm, depth: 0 },
  { re: /^[ \t]*export[ \t]+const[ \t]+down(?:[ \t]*:[ \t]*[\w.<>]+)?[ \t]*=\s*/gm, depth: 0 },
  // A method of the exported object or of a class.
  { re: /^[ \t]*(?:public[ \t]+)?(?:async[ \t]+)?down[ \t]*(?=\()|^[ \t]*down[ \t]*:[ \t]*(?=[(A-Za-z_$])/gm, depth: 1 },
];

function scriptRanges(masked) {
  // A slash that is left is a regular expression or a division: its braces cannot be told.
  if (masked.includes('/')) return null;
  /** The open braces around a position, as the positions where they open. */
  const around = (at) => {
    const open = [];
    for (let i = 0; i < at; i++) {
      if (masked[i] === '{') open.push(i);
      else if (masked[i] === '}') open.pop();
    }
    return open;
  };
  const ranges = [];
  for (const header of SCRIPT_HEADERS) {
    for (const m of masked.matchAll(header.re)) {
      const open = around(m.index);
      if (open.length !== header.depth) continue;
      if (header.depth === 1) {
        const before = masked.slice(0, open[0]);
        if (!/(\bclass\b[^{};]*|module\.exports\s*=\s*|export\s+default\s*)$/.test(before)) continue;
      }
      let at = m.index + m[0].length;
      const skip = (re) => {
        re.lastIndex = at;
        const found = re.exec(masked);
        if (found) at = re.lastIndex;
        return found;
      };
      skip(/(?:async\b\s*)?(?:function\b\s*\*?\s*(?:[A-Za-z_$][\w$]*)?\s*)?/y);
      if (masked[at] === '(') at = closeOf(masked, at);
      else if (!skip(/[A-Za-z_$][\w$]*/y)) return null;
      if (at === -1) return null;
      skip(/\s*(?::\s*[\w.<>[\]| ,]+?(?=\s*(?:=>|\{)))?\s*/y);
      const arrow = skip(/=>\s*/y);
      let end = -1;
      if (masked[at] === '{') end = closeOf(masked, at);
      else if (arrow) {
        // An arrow with no braces ends at the first semicolon that is in no bracket.
        let depth = 0;
        for (let i = at; i < masked.length && depth >= 0; i++) {
          if ('([{'.includes(masked[i])) depth++;
          else if (')]}'.includes(masked[i])) depth--;
          else if (masked[i] === ';' && depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end === -1) return null;
      ranges.push([m.index, end]);
    }
  }
  return ranges;
}

/**
 * Where the rollback functions (`down`, `downgrade`) of a migration are, as `[from, to]` pairs. Null when code cannot
 * tell: an unknown language, a source it cannot split, or a rollback function that anything outside it names (it can then
 * run as part of the upgrade).
 */
function rollbackRanges(file, source) {
  let masked = null;
  let ranges = null;
  if (/\.py$/i.test(file)) {
    masked = mask(source, PYTHON);
    ranges = masked && indentedRanges(masked, /^()def (?:downgrade|down)\s*\(/, false);
  } else if (/\.rb$/i.test(file)) {
    masked = mask(source, RUBY);
    ranges = masked && indentedRanges(masked, /^(\s*)def (?:self\.)?down\b/, true);
  } else if (/\.[cm]?[jt]s$/i.test(file)) {
    masked = mask(source, SCRIPT);
    ranges = masked && scriptRanges(masked);
  }
  if (!ranges) return null;
  const exported = /^[ \t]*(?:module\.exports\s*=|export)\s*\{\s*up\s*,\s*down\s*,?\s*\}[ \t]*;?/gm;
  const allowed = [...ranges, ...[...masked.matchAll(exported)].map((m) => [m.index, m.index + m[0].length])];
  const named = [...masked.matchAll(/(?<![A-Za-z0-9_$])(?:down|downgrade)(?![A-Za-z0-9_$])/g)];
  return named.every((m) => allowed.some(([from, to]) => m.index >= from && m.index < to)) ? ranges : null;
}

// ---- rule 19: external hosts ----

/** The host of each URL of one line, with where the URL begins. User names and passwords are never part of it. */
function hostsIn(line) {
  const out = [];
  for (const m of line.matchAll(/https?:\/\//gi)) {
    const authority = /^[^\s/?#"'`<>\\]*/.exec(line.slice(m.index + m[0].length))[0];
    const after = authority.slice(authority.lastIndexOf('@') + 1);
    const host = /^\[([0-9A-Fa-f:.]+)\]/.exec(after) || /^()?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/u.exec(after);
    if (host) out.push({ host: (host[1] || host[0]).toLowerCase(), index: m.index });
  }
  return out;
}

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|::1|example\.(com|org|net))$/;
const isLocalHost = (host) => LOCAL_HOSTS.test(host) || host.endsWith('.example.com');

/** Whether a text names exactly this host: never as a part of a longer name, or as the user name before `@`. */
function namesHost(text, host) {
  const written = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_.-])${written}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}]|@|:[^\\s/"'\`]*@)`, 'iu').test(text);
}

// 5.2.0, from three runs: a URL that is a name and not a call held cards for the user.
const IDENTIFIER_HOSTS = /^(json-schema\.org|(www\.)?w3\.org|schemas\.openxmlformats\.org|schemas\.microsoft\.com|schemas\.xmlsoap\.org|purl\.org|xmlns\.com|ns\.adobe\.com|docs\.oasis-open\.org|(www\.)?omg\.org|schema\.org|(www\.|maven\.)?apache\.org|(www\.)?gnu\.org|opensource\.org|creativecommons\.org|spdx\.org)$/;
// What stands right before a URL that is a name. It releases that URL only, not the others of the line.
const IDENTIFIER_BEFORE = /(["']\$(schema|id)["']\s*:\s*["']|\bxmlns(:[\w.-]+)?\s*=\s*["']|schemaLocation\s*=\s*["'][^"']*|SPDX-License-Identifier\b[^"'`]*)$/i;
const isIdentifier = (line, { host, index }) => IDENTIFIER_HOSTS.test(host) || IDENTIFIER_BEFORE.test(line.slice(0, index)) || /^\s*<!DOCTYPE\b/i.test(line);

module.exports = { classify, MIGRATION, SCHEMA, newRemovals, rollbackRanges, hostsIn, isLocalHost, namesHost, isIdentifier };
