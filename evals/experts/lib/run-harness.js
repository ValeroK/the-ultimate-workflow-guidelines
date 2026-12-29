'use strict';

// PLAN-run-faults.md, card 0: the shared harness of the unattended run (goal G4).
//
// What is real: `experts.js run-start`, the run script it stages, every command of every command step (run in a shell in a
// temporary git repository), `verify.js`, git and the commit gates. What is a fake: the model roles only. A fake model role
// that edits code writes real files and runs the real command its prompt names. No command's JSON answer is typed here.
//
// Two rules keep a green run honest:
//   - There is no default success answer. An agent that is no command step and that no model role answers is a fault, and so
//     is a command step that cannot be read.
//   - The host's `parallel()` turns a thrown error into null, and a script may catch one. So every fault is recorded outside
//     the script and thrown after the script ends.
//
// Use:
//   const world = createWorld({ files, plan: planText({...}) });   // repositories in one temporary folder, own HOME
//   world.addRepo('demo', files);                                  // a second repository beside the main one
//   const started = world.start();                                 // real run-start; also { resume }, { resumeCard, accept }
//   const done = await world.run(started, standardModels({...}));  // the real staged script
//   done.result, done.calls, done.commands (what each command step ran and printed), done.labels()

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { stripMeta, readScript } = require('../../security-expert/lib/run-workflow.js');

// What the host throws for an agent that ends without its answer, for example at its maxTurns (a real run, 2026-12-29).
// A fake model role throws it; it is no fault of the harness.
const HOST_NO_ANSWER = new Error('agent({schema}): subagent completed without calling StructuredOutput (after in-conversation nudge)');

const PLUGIN = path.join(__dirname, '..', '..', '..', '.cursor-plugin', 'ultimate-workflow');
const CLI = path.join(PLUGIN, 'experts', 'experts.js');
const VERIFY = path.join(PLUGIN, 'hooks', 'verify.js');
const { extractFailures } = require(VERIFY);
// The lenses the review has beside the experts. A label that is neither is not a reviewer.
const CORE_LENSES = ['correctness', 'simplicity', 'surgical-scope', 'test-coverage'];
const EXPERTS = require(CLI).list(PLUGIN).experts.map((e) => e.name);

const AGENT_NAMESPACE = 'ultimate-workflow:';
const COMMAND_TIMEOUT_MS = 120000;
// Far above what a healthy run of these tests asks for. Past it the script is taken to loop.
const MAX_CALLS = 600;
const fwd = (p) => String(p).replace(/\\/g, '/');

/**
 * The one environment of everything a harness test starts (the plan's "Rules for all cards"). The inherited plugin and git
 * variables go, and so do NODE_TEST_CONTEXT (with it a child `node --test` is not a normal run and can exit 0) and
 * NODE_OPTIONS. `extra` is put on top; a key set to undefined is removed.
 */
function environment({ home, tmp = home, extra = {}, base = process.env }) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (/^(ULTIMATE_WORKFLOW_|GIT_)/i.test(k) || /^(EMAIL|NODE_TEST_CONTEXT|NODE_OPTIONS)$/i.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, TMPDIR: tmp, TEMP: tmp, TMP: tmp, GIT_CONFIG_NOSYSTEM: '1' }, extra);
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}

/** The last line that is a JSON object, else the last line with text: what a command step's agent is told to report. */
function reportedLine(output) {
  const lines = String(output).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try {
      JSON.parse(lines[i]);
      return lines[i];
    } catch {}
  }
  return lines[lines.length - 1] || '';
}

const jsonOf = (line) => {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

const made = [];
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

/** One git repository of a world. Its `dir` can move: the run folder of another repository takes its place. */
function repository(world, dir) {
  const at = (rel) => path.join(repo.dir, rel);
  const repo = {
    dir,
    git(...args) {
      const r = spawnSync('git', args, { cwd: repo.dir, env: world.env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, `git ${args.join(' ')} in ${repo.dir}: ${r.stderr}`);
      return r.stdout.replace(/\s+$/, '');
    },
    write(rel, text) {
      fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      fs.writeFileSync(at(rel), text);
    },
    read: (rel) => fs.readFileSync(at(rel), 'utf8'),
    exists: (rel) => fs.existsSync(at(rel)),
    remove: (rel) => fs.rmSync(at(rel), { force: true }),
    commit(message) {
      repo.git('add', '-A');
      repo.git('commit', '-q', '-m', message);
      return repo.git('rev-parse', 'HEAD');
    },
    head: () => repo.git('rev-parse', 'HEAD'),
    branch: () => repo.git('rev-parse', '--abbrev-ref', 'HEAD'),
    /** The porcelain lines of the tree; empty for a clean one. */
    status: () => repo.git('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean),
    /** The files one commit changed, sorted. */
    filesOf: (ref) => repo.git('show', '--name-only', '--format=', ref).split('\n').filter(Boolean).sort(),
    /** A file as a commit or branch holds it, whole; null when it does not hold it. */
    show(ref, rel) {
      const r = spawnSync('git', ['show', `${ref}:${rel}`], { cwd: repo.dir, env: world.env, encoding: 'utf8' });
      return r.status === 0 ? r.stdout : null;
    },
  };
  return repo;
}

function initRepository(world, dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  const repo = repository(world, dir);
  repo.git('init', '-q', '-b', 'main');
  repo.git('config', 'user.email', 't@localhost');
  repo.git('config', 'user.name', 't');
  repo.git('config', 'core.autocrlf', 'false');
  repo.write('.gitignore', '.ultimate-workflow/\n');
  for (const [rel, text] of Object.entries(files)) repo.write(rel, text);
  repo.commit('init');
  return repo;
}

/** The text of an unconfirmed plan. `cards`: `{ name, title, paths: [], depends: [], experts: [] }`. */
function planText({ feature = 'f', front = {}, cards, extra = '' }) {
  const head = Object.entries({ phase: 'plan', plan_confirmed: false, tests_confirmed: false, experts: '[]', ...front }).map(([k, v]) => `${k}: ${v}`);
  const list = cards.map((c) => [`- ${c.name}: ${c.title || `card ${c.name}`}`, `  paths: ${c.paths.join(', ')}`, ...((c.depends || []).length ? [`  depends: ${c.depends.join(', ')}`] : []), ...(c.experts ? [`  experts: ${c.experts.join(', ') || 'none'}`] : [])].join('\n'));
  const tests = cards.map((c) => `### ${c.name}: ${c.title || `card ${c.name}`}\n- card ${c.name} works`);
  return `---\n${head.join('\n')}\n---\n\n# Plan: ${feature}\n\n${extra ? `${extra}\n\n` : ''}## Cards\n\n${list.join('\n')}\n\n## Tests\n\n${tests.join('\n\n')}\n`;
}

/**
 * A temporary folder with its own HOME and a main repository (`world.main`). With `plan`, the plan is written, confirmed
 * through the real confirm step and committed, so the tree is clean at the start.
 */
function createWorld({ feature = 'f', files = {}, plan = '', env = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uw-harness-')));
  made.push(root);
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(home);
  fs.mkdirSync(tmp);
  const world = { root, home, feature, planFile: `PLAN-${feature}.md`, env: environment({ home, tmp, extra: env }), repos: {} };
  world.main = initRepository(world, path.join(root, 'main'), files);

  /**
   * Another repository, nested in the main one at the folder `name`: card paths under `<name>/` are its files. The main
   * repository's `info/exclude` names it, so that a commit there never takes it in. `world.start` runs in the run folder.
   */
  world.addRepo = (name, repoFiles = {}) => {
    world.repos[name] = initRepository(world, path.join(world.main.dir, name), repoFiles);
    fs.mkdirSync(path.join(world.main.dir, '.git', 'info'), { recursive: true });
    fs.appendFileSync(path.join(world.main.dir, '.git', 'info', 'exclude'), `/${name}/\n`);
    return world.repos[name];
  };

  /**
   * The run folder of a world with other repositories: the real run-worktree, run in the user's checkout, and the
   * session moves there. `world.user` keeps the user's own checkouts, which the run never switches.
   */
  world.enterRunFolder = () => {
    if (world.user) return world.main;
    const r = world.cli(['run-worktree', '--plan', world.planFile, '--feature', feature]);
    assert.ok(r.json && r.json.ok === true, `run-worktree did not succeed:\n${r.stdout}${r.stderr}`);
    world.user = { main: repository(world, world.main.dir), repos: Object.fromEntries(Object.entries(world.repos).map(([name, repo]) => [name, repository(world, repo.dir)])) };
    // A repository object a test holds now names its worktree in the run folder.
    for (const name of Object.keys(world.repos)) world.repos[name].dir = path.join(r.json.folder, name);
    world.main.dir = r.json.folder;
    return world.main;
  };

  /** The session moves into another checkout: it is `world.main` from now on, for every command and model role. */
  world.moveTo = (dir) => {
    world.main = repository(world, dir);
    return world.main;
  };

  /** The harness shell: one command line, as the agent's Bash tool runs it. */
  world.sh = (command, { cwd = world.main.dir } = {}) => {
    const r = spawnSync(command, { cwd, env: world.env, shell: true, encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
    if (r.error) throw new Error(`the harness shell could not run ${command}: ${r.error.message}`);
    const line = reportedLine(`${r.stdout}\n${r.stderr}`);
    return { command, status: r.status, stdout: r.stdout, stderr: r.stderr, line, json: jsonOf(line) };
  };

  /** One `experts.js` command, with no shell: `{ status, stdout, stderr, line, json }`. */
  world.cli = (args, { cwd = world.main.dir } = {}) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: world.env, encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
    const line = reportedLine(`${r.stdout}\n${r.stderr}`);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, line, json: jsonOf(line) };
  };

  world.confirm = () => {
    for (const key of ['plan_confirmed', 'tests_confirmed']) {
      const r = world.cli(['present', '--confirm', key, '--plan', world.planFile]);
      assert.strictEqual(r.status, 0, `present --confirm ${key}: ${r.stdout}${r.stderr}`);
    }
  };

  /**
   * The real run-start. `resume: true` is a bare --resume; `resumeCard` with `accept` resumes one card. It must succeed
   * unless `refused: true` is passed, which returns the refusal for the test to read.
   */
  world.start = ({ resume = false, resumeCard = '', accept = false, flags = [], refused = false } = {}) => {
    // The main session ran run-finish on the session before, as phases/run.md says.
    if (world.last && world.last.result && world.last.result.ok === true && world.last.result.finish) world.finishLast();
    if (Object.keys(world.repos).length > 0) world.enterRunFolder();
    const args = ['run-start', '--plan', world.planFile, '--feature', feature, ...(resume ? ['--resume'] : []), ...(resumeCard ? ['--resume-card', resumeCard] : []), ...(accept ? ['--accept'] : []), ...flags];
    const r = world.cli(args);
    if (!refused) assert.ok(r.status === 0 && r.json && r.json.ok === true, `run-start did not succeed (exit ${r.status}):\n${r.stdout}${r.stderr}`);
    return { ...r, answer: r.json, scriptPath: r.json && r.json.scriptPath };
  };

  /** The script run-start staged, with the arguments it built in. */
  world.run = async (started, models, options = {}) => {
    assert.ok(started && started.scriptPath, 'run needs the answer of a run-start that staged a script');
    world.last = await runSource(world, readScript(started.scriptPath), models, options);
    return world.last;
  };

  /**
   * What the main session does right after the Workflow: run-finish on the result (the harvest branch, the record and
   * the report). Once for each result, however often a test asks. Returns its answer.
   */
  const finished = new WeakMap();
  world.finish = (result, extra = []) => {
    if (!finished.has(result)) {
      world.main.write('.ultimate-workflow/run/output.json', JSON.stringify({ result }));
      const r = world.cli(['run-finish', '--output', '.ultimate-workflow/run/output.json', '--plan', world.planFile, ...extra]);
      assert.ok(r.json && r.json.ok === true, r.stdout + r.stderr);
      finished.set(result, r.json);
    }
    return finished.get(result);
  };
  /** run-finish of the last run of this world. */
  world.finishLast = () => world.finish(world.last.result);

  if (plan) {
    world.main.write(world.planFile, plan);
    world.confirm();
    world.main.commit('the confirmed plan');
  }
  return world;
}

// ---- a command step, read from the prompt that run.js builds ----

const WRITE_HEAD = /(\d+)\. Write the file (.+?) with the Write tool\. Its whole content is between the markers, exactly, nothing added:\n<<<CONTENT\n/y;
const RUN_HEAD = /(?:Then run|Run) each of these shell commands with the Bash tool, one per Bash call, in order\./y;
const LIST_HEAD = 'report its last line.\n\n';

/** `{ files: [{ path, text }], commands: [] }` of a command step. It throws when any part of the step cannot be read. */
function parseStep(prompt) {
  const text = String(prompt).replace(/\r\n/g, '\n');
  const fail = (why) => {
    throw new Error(`cannot read the command step: ${why}`);
  };
  const files = [];
  let at;
  const first = /\n\nFirst:\n/.exec(text);
  const run = /\n\nRun each of these shell commands /.exec(text);
  if (first && (!run || first.index < run.index)) {
    at = first.index + first[0].length;
    for (;;) {
      WRITE_HEAD.lastIndex = at;
      const head = WRITE_HEAD.exec(text);
      if (!head) fail('a line after "First:" is not a file to write');
      const start = at + head[0].length;
      const end = text.indexOf('\nCONTENT>>>', start);
      if (end === -1) fail(`the CONTENT block of ${head[2]} is not closed`);
      files.push({ path: head[2], text: text.slice(start, end) });
      at = end + '\nCONTENT>>>'.length;
      if (text.startsWith('\n\n', at)) {
        at += 2;
        break;
      }
      if (!text.startsWith('\n', at)) fail(`text follows the end of the CONTENT block of ${head[2]}`);
      at += 1;
    }
  } else if (run) at = run.index + 2;
  else fail('it has no list of shell commands');
  RUN_HEAD.lastIndex = at;
  if (!RUN_HEAD.exec(text)) fail('it has no list of shell commands');
  const list = text.indexOf(LIST_HEAD, at);
  if (list === -1) fail('the list of commands does not start');
  const commands = text.slice(list + LIST_HEAD.length).replace(/\n+$/, '').split('\n').map((l, i) => {
    const m = /^(\d+)\. (.+)$/.exec(l);
    if (!m || Number(m[1]) !== i + 1) fail(`line ${i + 1} of the list is not command ${i + 1}: ${JSON.stringify(l)}`);
    return m[2];
  });
  return { files, commands };
}

// ---- the script ----

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const isStepSchema = (schema) => Boolean(schema && Array.isArray(schema.required) && schema.required[0] === 'outputs');

/**
 * Run the text of a workflow script in a world. `models(agent)` answers the model roles and returns undefined for a role
 * it does not know. Options:
 *   args              the script's arguments (a staged script has its own built in)
 *   before(step)      called before a command step runs: `{ label, files, commands }`
 *   relay(step, out)  what the command runner copies back, for tests of a bad copy; `out` is `[{ command, output }]`
 *   maxCalls          the cap on all agent() calls, command steps included
 *
 * Past the cap the run rejects with a CallCapError, also when the script catches errors: that call and each later one
 * never settle. A timeout of node:test would not do, because a loop of synchronous commands can keep its timer from running.
 */
async function runSource(world, source, models, { args = {}, before, relay, maxCalls = MAX_CALLS } = {}) {
  const calls = [];
  const commands = [];
  const phases = [];
  const logs = [];
  const faults = [];

  const commandStep = (label, prompt) => {
    let step;
    try {
      step = parseStep(prompt);
    } catch (err) {
      throw new Error(`the agent "${label}": ${err.message}`);
    }
    if (before) before({ label, ...step });
    for (const f of step.files) {
      const file = path.resolve(world.main.dir, f.path);
      if (!file.startsWith(`${world.root}${path.sep}`)) throw new Error(`the agent "${label}" writes outside the temporary folder: ${f.path}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, f.text);
    }
    const outputs = step.commands.map((command) => {
      const r = world.sh(command);
      commands.push({ label, ...r });
      return { command, output: r.line };
    });
    return { outputs: relay ? relay({ label, ...step }, outputs) : outputs };
  };

  const answer = async (prompt, opts) => {
    const label = String(opts.label || '');
    if (typeof opts.agentType === 'string' && !opts.agentType.startsWith(AGENT_NAMESPACE)) throw new Error(`the agent "${label}" has the type "${opts.agentType}" without the "${AGENT_NAMESPACE}" prefix`);
    const call = { prompt, ...opts };
    calls.push(call);
    if (isStepSchema(opts.schema)) return commandStep(label, prompt);
    const said = models ? await models(modelAgent(world, call, commands)) : undefined;
    if (said === undefined) throw new Error(`the agent "${label}" is no known model role and no command step`);
    return said;
  };

  let asked = 0;
  let passCap;
  const capPassed = new Promise((resolve, reject) => {
    passCap = reject;
  });

  const agent = async (prompt, opts = {}) => {
    asked += 1;
    if (asked > maxCalls) {
      const err = new Error(`the harness stopped this run: more than ${maxCalls} agent calls, the last with the label "${opts.label || ''}"`);
      err.name = 'CallCapError';
      passCap(err);
      return new Promise(() => {});
    }
    try {
      return await answer(prompt, opts);
    } catch (err) {
      if (err !== HOST_NO_ANSWER) faults.push(err);
      throw err;
    }
  };
  // As the host's parallel(): a failure becomes null for its slot and the others still run.
  const parallel = async (thunks) => Promise.all(thunks.map(async (t) => {
    try {
      return await t();
    } catch {
      return null;
    }
  }));

  const fn = new AsyncFunction('args', 'agent', 'parallel', 'phase', 'log', stripMeta(source));
  let result;
  let thrown = null;
  try {
    result = await Promise.race([fn(args, agent, parallel, (name) => phases.push(name), (msg) => logs.push(msg)), capPassed]);
  } catch (err) {
    thrown = err;
  }
  if (thrown && thrown.name === 'CallCapError') throw thrown;
  if (faults.length > 0) {
    const err = new Error(`the harness failed this run: ${faults.map((f) => f.message).join('\n')}`);
    err.cause = faults[0];
    throw err;
  }
  if (thrown) throw thrown;
  return { result, calls, commands, phases, logs, labels: () => calls.map((c) => c.label) };
}

// ---- the model roles ----

/** What a fake model role can do: the same things the real agent does, on real files and with real commands. */
function modelAgent(world, call, commands) {
  const label = String(call.label || '');
  const bare = label.replace(/:retry$/, '');
  const colon = bare.indexOf(':');
  const agent = {
    world,
    call,
    label,
    prompt: call.prompt,
    who: colon === -1 ? bare : bare.slice(0, colon),
    role: colon === -1 ? '' : bare.slice(colon + 1),
    /** Run one command in the harness shell, on the record of the run. */
    sh(command, opts) {
      const r = world.sh(command, opts);
      commands.push({ label, ...r });
      return r;
    },
    /** Write a file of this card's folder, as an agent does with its Write tool. */
    saveCardFile(name, text) {
      world.main.write(`.ultimate-workflow/run/${world.feature}/cards/${agent.who}/${name}`, text);
    },
    /** The tester is told to write the reason of the n-th test of unexpectedlyPassing to unproven-<n>.txt. Returns the answer. */
    writesUnproven(answer) {
      (answer.unexpectedlyPassing || []).forEach((t, i) => {
        const own = (answer.passingReasons || []).find((r) => r && r.test === t);
        if (own) agent.saveCardFile(`unproven-${i + 1}.txt`, `${t}: ${own.why}`);
      });
      return answer;
    },
    /** The code round is told to write the account of the n-th dispute of testDisputes to dispute-<round>-<n>.txt. */
    writesDisputes(round, list) {
      list.forEach((d, i) => agent.saveCardFile(`dispute-${round}-${i + 1}.txt`, `${d.test}: ${d.why}`));
    },
    /** Where a file name of the plan is: `<folder>/path` is in the repository at that folder, any other name in the main one. */
    place(name) {
      const at = Object.keys(world.repos).filter((r) => name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
      const repo = at ? world.repos[at] : world.main;
      return { repo, dir: repo.dir, rel: at ? name.slice(at.length + 1) : name };
    },
    /** Write each file of `files`; a value of null deletes the file. */
    edit(files) {
      for (const [name, text] of Object.entries(files)) {
        const { repo, rel } = agent.place(name);
        if (text === null) repo.remove(rel);
        else repo.write(rel, text);
      }
      return Object.keys(files);
    },
    /**
     * Run the real verify command that the prompt names. In a plan with no command for related tests the prompt asks for
     * a targeted file: `targeted` is the command line that is written into it.
     */
    verify({ targeted = '' } = {}) {
      const named = /then run `([^`]*--targeted-file [^`]*)`/.exec(call.prompt);
      if (named) {
        assert.ok(targeted, `the agent "${label}" is asked for a targeted run, so the test gives the command`);
        // Into the file that the command of the prompt names, as an agent does.
        const file = path.resolve(world.main.dir, /--targeted-file "?([^\s"]+)/.exec(named[1])[1]);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${targeted}\n`);
        return agent.sh(named[1]);
      }
      const plain = /After each change run `([^`]+)`/.exec(call.prompt);
      assert.ok(plain, `the prompt of "${label}" names no verify command`);
      return agent.sh(plain[1]);
    },
  };
  return agent;
}

/** A BUILT answer from a real verify run. */
const built = (verified, filesChanged, extra = {}) => ({
  green: verified.status === 0,
  filesChanged,
  summary: verified.status === 0 ? 'the verify command passed' : 'the verify command failed',
  ...(verified.status === 0 ? {} : { failureOutput: verified.stdout.slice(-3000) || verified.stderr.slice(-3000) }),
  ...extra,
});

/** Apply an edit: an object of files, or a function that edits through the agent and returns the names it changed. */
const apply = (agent, change) => (typeof change === 'function' ? change(agent) : agent.edit(change));

/** The marker of the saved diff that a review prompt names, as a real lane echoes it. */
function echoedMarker(prompt) {
  const saved = /saved at (\S+\.diff)/.exec(prompt);
  const header = saved && fs.existsSync(saved[1]) ? /uw-review-marker: (\S+)/.exec(fs.readFileSync(saved[1], 'utf8')) : null;
  return header ? header[1] : '';
}

/**
 * The model roles of a run. Each part is given by the test; a role with no part is unknown, and the harness fails on it.
 *   cards     { name: { tests: files, code: files | fn(agent, round), answer: {} extra fields of the build answer } }
 *   reviewers true: each review lens answers, the skeptic confirms every finding
 *   findings  { lens: [finding] } for the first review (labels `review:<lens>`); a later review finds nothing
 *   fix       fn(agent) that edits for `review-fix:<n>` and `full-suite:fix-<n>` and returns the names it changed
 *   override  fn(agent), asked first; undefined goes on to the parts above
 * The full run is always there: it runs its real commands. The harvest proposes nothing.
 */
function standardModels({ cards = {}, reviewers = true, findings = {}, fix = null, override = null } = {}) {
  return async (agent) => {
    if (override) {
      const own = await override(agent);
      if (own !== undefined) return own;
    }
    const { who, role, prompt, label } = agent;
    const card = cards[who];
    if (card && role === 'write-tests' && card.tests) {
      const written = agent.edit(card.tests);
      // The tests of each repository run in its folder; they are red when one of these runs fails.
      const places = new Map();
      for (const name of written) {
        const at = agent.place(name);
        places.set(at.dir, [...(places.get(at.dir) || []), at.rel]);
      }
      const runs = [...places].map(([cwd, list]) => agent.sh(`node --test ${list.join(' ')}`, { cwd }));
      return { filesWritten: written, testsFailAsExpected: runs.some((r) => r.status !== 0), testCommand: 'node --test', targetedCommand: runs[0].command, summary: 'tests written and run' };
    }
    const attempt = /^attempt-(\d+)$/.exec(role);
    if (card && attempt && card.code) {
      const changed = typeof card.code === 'function' ? card.code(agent, Number(attempt[1])) : agent.edit(card.code);
      const verified = agent.verify({ targeted: `node --test ${Object.keys(card.tests || {}).join(' ')}` });
      // The lessons are a file that the agent writes itself (its prompt names it), not a field of its answer.
      const { lessons, ...answer } = card.answer || {};
      if (lessons) agent.world.main.write(`.ultimate-workflow/run/${agent.world.feature}/cards/${who}/lessons.txt`, lessons.join('\n'));
      return built(verified, changed, answer);
    }
    if (fix && ((who === 'review-fix' && /^\d+$/.test(role)) || (/^full-suite/.test(who) && /^fix-\d+$/.test(role)))) {
      const changed = apply(agent, fix);
      // A fix of several findings is asked to name the ones it resolved; this healthy one resolves each.
      const numbered = /List in resolved /.test(prompt) ? { resolved: [...prompt.matchAll(/^(\d+)\. .+ at /gm)].map((m) => Number(m[1])) } : {};
      return built(agent.verify({ targeted: 'node --test' }), changed, numbered);
    }
    if (label === 'harvest') return { proposals: [], discarded: [] };
    // The root-cause step of a final repair (rule 11). It reads and reports; it changes nothing.
    if (/^root-cause-\d+$/.test(role)) return { cause: 'the fake found a cause', evidence: 'the fake read the output', whyNotFixed: 'the fake says why', plan: 'the fake plans another fix' };
    if (reviewers && /^review(-fixups(-\d+)?)?$/.test(who)) {
      if (role === 'refute') {
        const indexes = [...prompt.matchAll(/^\s*"index": (\d+),?$/gm)].map((m) => Number(m[1]));
        assert.ok(indexes.length > 0, `the prompt of "${label}" holds no finding`);
        return { verdicts: indexes.map((index) => ({ index, verdict: 'confirmed', reason: 'the failure is reachable' })) };
      }
      if (CORE_LENSES.includes(role) || EXPERTS.includes(role)) {
        // The lane reads the saved diff the prompt names and echoes its marker, as a real lane does.
        return { lensVerdict: 'read', diffMarker: echoedMarker(prompt), findings: who === 'review' ? findings[role] || [] : [] };
      }
    }
    return undefined;
  };
}

let treeAnswers = null;
/**
 * One real answer of each command around a fix (`fix-before`, `fix-after`, `fix-hold`), for the fake runs that have no
 * tree: they put their own file lists over these and type no other field. Made once for a test process.
 */
function realTreeAnswers() {
  if (treeAnswers) return treeAnswers;
  const world = createWorld({ files: { 'src/a.js': 'module.exports = 1;\n' }, plan: planText({ cards: [{ name: 'a', paths: ['src/a.js'] }] }) });
  const run = (args) => {
    const r = world.cli(args);
    assert.ok(r.status === 0 && r.json && r.json.ok === true, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r.json;
  };
  const before = run(['fix-before', '--plan', world.planFile, '--feature', 'f', '--base', world.main.head()]);
  world.main.write('src/a.js', 'module.exports = 2;\n');
  const after = run(['fix-after', '--plan', world.planFile, '--feature', 'f', '--base', world.main.head(), '--unresolved']);
  world.main.write('.ultimate-workflow/run/fix-held.json', '["src/a.js"]');
  const hold = run(['fix-hold', '--plan', world.planFile, '--from', '.ultimate-workflow/run/fix-held.json']);
  treeAnswers = { before, after, hold };
  return treeAnswers;
}

/**
 * A real failed run of verify.js whose runner prints `output`: a list of names becomes one TAP "not ok" line for each,
 * a text is printed as it is. The runner is a targeted command, so the plan of the world needs a test_command. verify.js
 * itself writes what loop-step reads. `sh` is the shell of the caller (an agent's, or the world's).
 */
function failedRun(world, output, { sh = world.sh } = {}) {
  const text = Array.isArray(output) ? output.map((name, i) => `not ok ${i + 1} - ${name}`).join('\n') : String(output);
  world.main.write('.ultimate-workflow/failing/output.txt', text);
  world.main.write('.ultimate-workflow/failing/runner.js', "process.stdout.write(require('fs').readFileSync('.ultimate-workflow/failing/output.txt', 'utf8'));\nprocess.exit(1);\n");
  world.main.write('.ultimate-workflow/run/targeted.txt', 'node .ultimate-workflow/failing/runner.js\n');
  const r = sh(`node "${fwd(VERIFY)}" --plan ${world.planFile} --targeted-file .ultimate-workflow/run/targeted.txt`);
  assert.strictEqual(r.status, 1, `the failed run did not fail as asked: ${r.stdout}${r.stderr}`);
  return r;
}

module.exports = { HOST_NO_ANSWER, echoedMarker, failedRun, realTreeAnswers, PLUGIN, CLI, VERIFY, fwd, environment, createWorld, planText, parseStep, runSource, standardModels, built };
