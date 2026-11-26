'use strict';

// Which folder a shell command acts in. Pure: text in, folders out.
//
// A hook gets the folder the host's shell is in. `git -C <dir> commit` and `cd <dir> && git commit` commit somewhere
// else, and until 5.3.0 the commit check read the shell's folder for them. This reads enough of the command to follow
// `cd`, subshells and git's own folder options. It is not a shell: a folder it cannot read (a variable, a command
// substitution) is reported as unknown (`dir: null`), never guessed.

const os = require('node:os');
const path = require('node:path');
const gates = require('./gates.js');

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=/;
const LEADING_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'time']);
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

/**
 * The command as words and separators. A word the shell would build at run time is marked `dynamic`. Each word has its
 * place in the text (`from`, `to`), and `data` of the list holds the places of comments and heredoc bodies.
 */
function tokenize(command) {
  const s = String(command || '');
  const out = [];
  out.data = [];
  const heredocs = [];
  let word = null;
  let i = 0;
  const add = (text, dynamic) => {
    if (!word) word = { word: '', dynamic: false, from: i };
    word.word += text;
    if (dynamic) word.dynamic = true;
  };
  const end = () => {
    if (word) out.push({ ...word, to: i });
    word = null;
  };
  const sep = (value) => {
    end();
    out.push({ sep: value });
  };

  // `$HOME` is the one variable with a value known here. Returns the index after what it read.
  const dollar = (i) => {
    const home = /^\$(HOME\b|\{HOME\})/.exec(s.slice(i));
    if (home) {
      add(os.homedir(), false);
      return i + home[0].length;
    }
    if (s[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')' && --depth === 0) break;
      }
      add(s.slice(i, j + 1), true);
      return j + 1;
    }
    add('$', true);
    return i + 1;
  };

  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const close = s.indexOf("'", i + 1);
      const stop = close === -1 ? s.length : close;
      add(s.slice(i + 1, stop), false);
      i = stop + 1;
    } else if (c === '"') {
      add('', false);
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && '"\\$`\n'.includes(s[i + 1])) {
          add(s[i + 1], false);
          i += 2;
        } else if (s[i] === '$') i = dollar(i);
        else {
          add(s[i], s[i] === '`');
          i++;
        }
      }
      i++;
    } else if (c === '\\') {
      if (s[i + 1] !== '\n') add(s[i + 1] || '', false);
      i += 2;
    } else if (c === '$') i = dollar(i);
    else if (c === '`') {
      add(c, true);
      i++;
    } else if (c === '#' && !word) {
      const from = i;
      while (i < s.length && s[i] !== '\n') i++;
      out.data.push([from, i]);
    } else if (c === ' ' || c === '\t' || c === '\r') {
      end();
      i++;
    } else if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<') {
      const m = /^<<(-?)[ \t]*(['"]?)\\?([A-Za-z_][A-Za-z0-9_]*)\2/.exec(s.slice(i));
      if (m) {
        end();
        heredocs.push({ tabs: m[1] === '-', name: m[3] });
        i += m[0].length;
      } else {
        add(c, false);
        i++;
      }
    } else if (c === '\n') {
      sep('\n');
      i++;
      // The bodies of the heredocs opened on this line are data, not commands.
      const body = i;
      while (heredocs.length > 0) {
        const doc = heredocs.shift();
        while (i < s.length) {
          const nl = s.indexOf('\n', i);
          const stop = nl === -1 ? s.length : nl;
          const line = s.slice(i, stop);
          i = stop + 1;
          if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.name) break;
        }
      }
      if (i > body) out.data.push([body, i]);
    } else if ((c === '&' && s[i + 1] === '&') || (c === '|' && s[i + 1] === '|')) {
      sep(c + c);
      i += 2;
    } else if (c === '&' && (s[i - 1] === '>' || s[i - 1] === '<' || s[i + 1] === '>')) {
      add(c, false);
      i++;
    } else if (';|&()'.includes(c)) {
      sep(c);
      i++;
    } else {
      add(c, false);
      i++;
    }
  }
  end();
  return out;
}

/** `value` as seen from the folder `from`, or null when it cannot be known. */
function follow(from, value) {
  if (!value || value.dynamic) return null;
  let v = value.word;
  if (v === '~' || v.startsWith('~/')) v = os.homedir() + v.slice(1);
  else if (v.startsWith('~')) return null;
  // Git Bash writes a drive as /c/...
  if (process.platform === 'win32') v = v.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  if (path.isAbsolute(v)) return path.resolve(v);
  return from ? path.resolve(from, v) : null;
}

const SHELL = /(^|\/)(bash|sh|zsh|dash|ksh)(\.exe)?$/;

/** Whether the words of one command give a shell or `eval` a script that runs `git commit`. */
function scriptCommits(words) {
  const at = words.findIndex((w) => SHELL.test(w.word) || w.word === 'eval');
  if (at === -1) return false;
  let script;
  if (words[at].word === 'eval') script = words.slice(at + 1).map((w) => w.word).join(' ');
  else {
    const flag = words.findIndex((w, n) => n > at && /^-[A-Za-z]*c$/.test(w.word));
    if (flag === -1 || !words[flag + 1]) return false;
    script = words[flag + 1].word;
  }
  return commitTargets(script, '').length > 0;
}

/**
 * What the command does where, starting in `cwd`: `{ commits: [dir|null], last: dir|null, unfollowed }`. `commits` has
 * one entry for each `git commit` that was followed; `last` is the folder of the last simple command. `unfollowed`: the
 * command may also run a commit that is not in `commits`, one in a script of another shell or one that only the plain
 * split of gates.js sees.
 */
function read(command, cwd) {
  const commits = [];
  const followed = [];
  let inScript = false;
  const stack = [];
  let dir = cwd || null;
  let last = dir;
  let words = [];

  const simple = (next) => {
    const t = words;
    words = [];
    let i = 0;
    const env = {};
    while (i < t.length) {
      const m = ASSIGNMENT.exec(t[i].word);
      if (m) env[m[1]] = { word: t[i].word.slice(m[0].length), dynamic: t[i].dynamic };
      else if (!LEADING_WORDS.has(t[i].word)) break;
      i++;
    }
    if (i >= t.length) return;
    if (scriptCommits(t)) inScript = true;
    last = dir;
    const name = t[i].word;
    i++;
    if (name === 'cd' || name === 'pushd') {
      // A `cd` in a pipeline or in the background runs in its own shell.
      if (next === '|' || next === '&') return;
      while (i < t.length && /^-[LPe@]+$|^--$/.test(t[i].word)) i++;
      if (i >= t.length) dir = name === 'cd' ? os.homedir() : null;
      else dir = t[i].word === '-' ? null : follow(dir, t[i]);
    } else if (name === 'popd') dir = null;
    else if (name === 'git') {
      let base = dir;
      let workTree = env.GIT_WORK_TREE;
      let gitDir = env.GIT_DIR;
      while (i < t.length && t[i].word.startsWith('-')) {
        const [option, ...rest] = t[i].word.split('=');
        const joined = rest.length > 0 ? { word: rest.join('='), dynamic: t[i].dynamic } : null;
        const value = joined || t[i + 1];
        if (option === '-C') base = follow(base, value);
        else if (option === '--work-tree') workTree = value;
        else if (option === '--git-dir') gitDir = value;
        i += !joined && GIT_OPTIONS_WITH_VALUE.has(option) ? 2 : 1;
      }
      if (!t[i] || t[i].word !== 'commit') return;
      followed.push([t[0].from, t[t.length - 1].to]);
      // A git directory given without a work tree says where the history is, not which files are committed.
      if (workTree) commits.push(follow(base, workTree));
      else commits.push(gitDir ? null : base);
    }
  };

  const tokens = tokenize(command);
  for (const token of tokens) {
    if (token.sep === undefined) {
      words.push(token);
      continue;
    }
    simple(token.sep);
    if (token.sep === '(') stack.push(dir);
    else if (token.sep === ')' && stack.length > 0) dir = stack.pop();
  }
  simple('');
  // What is left without the followed commits, comments and heredoc bodies: the plain split must find no commit in it.
  const rest = String(command || '').split('');
  for (const [from, to] of [...followed, ...tokens.data]) for (let i = from; i < to && i < rest.length; i++) if (rest[i] !== '\n') rest[i] = ' ';
  return { commits, last, unfollowed: inScript || (commits.length > 0 && gates.isCommitCommand(rest.join(''))) };
}

/**
 * The folder of each `git commit` a shell command runs from `cwd`; null for a folder that cannot be read. Empty when
 * it runs none.
 */
function commitTargets(command, cwd) {
  const { commits, unfollowed } = read(command, cwd);
  // A commit that was not followed (in `bash -c "..."`, or one only the plain split in gates.js sees) is judged in the
  // shell's folder, also beside the commits that were followed: detection is never weaker than the plain split.
  const shell = cwd || null;
  if (commits.length > 0) return unfollowed && !commits.includes(shell) ? [...commits, shell] : commits;
  return unfollowed || gates.isCommitCommand(command) ? [shell] : [];
}

/** Whether a shell command runs `git commit`: everything the plain split sees, and a quoted folder name as well. */
function isCommitCommand(command) {
  return commitTargets(command, '').length > 0;
}

module.exports = { tokenize, read, commitTargets, isCommitCommand };
