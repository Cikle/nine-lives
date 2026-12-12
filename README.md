<h1 align="center"><img src="assets/logo.svg" alt="nine-lives" width="234"></h1>

<p align="center">Cats have nine lives. Your repo only has one, so this plugin makes sure Claude Code does not spend it.</p>

It teaches Claude a safe git workflow (a skill) and stops the dangerous commands before they run (hooks). Every rule is adjustable, so nobody gets blocked for something they have always done.

## Install

**1. As a plugin (skill, hooks and the `/nine-lives` command):**

```
/plugin marketplace add cikle/nine-lives
/plugin install nine-lives@nine-lives
```

Needs `node` and `git` on your PATH. No other dependencies.

**2. Skill only, with the skills CLI:**

```
npx skills add cikle/nine-lives
```

This installs `SKILL.md` and nothing else. Claude is told the rules, but nothing enforces them. Use way 1 for the hooks.

To remove everything: `/plugin uninstall nine-lives@nine-lives`.

## Before and after

Without nine-lives, Claude runs this and the remote is rewritten. With it:

```
> Claude runs:  git push --force origin main

nine-lives [force-push]: force push can overwrite other people's commits and
cannot be undone on the remote.
Instead: Push normally. If the remote moved, `git pull --rebase` on your branch
first. For your own branch only, ask the user to approve `--force-with-lease`.
To change this: {"allowCommands":["git push --force origin main"]} allows just
this command; {"rules":{"force-push":"warn"}} in .claude/nine-lives.json only
warns ("off" stops it).

> Claude: Force push is blocked. I'll create a branch, push that, and open a pull request.
```

The call never ran. Claude got the reason and the safe alternative in the same message, so it fixes its own plan instead of asking you.

## How to turn a rule off

Every deny and every prompt ends with the exact line that changes it. Put it in `.claude/nine-lives.json` (this project) or `~/.claude/nine-lives.json` (all projects):

```json
{ "rules": { "merge-gate": "warn" } }
```

`"warn"` lets the command run and only tells Claude why it is risky; `"off"` stops the rule. `/nine-lives` lists every rule with its mode, `/nine-lives stats` names the rules that asked more than 5 times on one day. Two lines are read only from `~/.claude/nine-lives.json`, so a repo you clone cannot loosen them:

- The config-edit check: `{"rules":{"config-edit":"warn"}}` (`ask`, `warn` or `deny`).
- What an `ask` becomes in bypass mode: `{"bypass":{"infra-delete":"warn"}}` (see [Bypass mode](#bypass-mode-no-prompts)).

## How it works

Claude Code runs a `PreToolUse` hook before every Bash, Read and Grep call. The hook is a single Node script. It loads your config, splits the command (including `bash -c`, `eval`, subshells and `git -C`), checks each part against the rules, and answers with one of four modes.

```mermaid
flowchart LR
    A["Tool call"] --> B["Load config"] --> C{"Rule matches?"}
    C -- no --> R["Runs"]
    C -- yes --> D{"You allowed it?"}
    D -- yes --> R
    D -- no --> M{"Mode"}
    M -- off --> R
    M -- warn --> W["Runs, with a risk note"]
    M -- ask --> Q["Permission prompt"]
    M -- block --> X["Stopped, with a safe alternative"]
```

Secret scanning happens at commit time, on the staged diff:

```mermaid
flowchart LR
    A["git commit"] --> B["Read the staged diff, or the full diff with -a"]
    B --> C["Skip files matched by ignorePaths"]
    C --> D["Match secret-type file names and about 15 key formats"]
    D --> E{"Anything found?"}
    E -- "no" --> F["Commit runs"]
    E -- "yes" --> G["Report file:line, kind and a masked value, never the full value"]
    G --> H["Mode of secret-scan decides: block by default"]
```

## Rules

The default column is the `balanced` preset. Ids are what you use in the config.

| Rule | Default | Why | What it does |
|---|---|---|---|
| `force-push` | block | Overwrites other people's commits on the remote | `git push --force`, `-f`, `-fu`, `+branch`, `--mirror` |
| `force-lease` | warn | Safer than `--force`, still rewrites the remote branch | `git push --force-with-lease` |
| `push-main` | ask | Skips review and CI | Pushes to a protected branch, including `HEAD:main`, `:main`, `--all`, and a bare `git push` while on main |
| `commit-main` | warn | Work on main is unreviewed | `git commit` and `--amend` while on a protected branch. A repo with no commits yet is allowed |
| `history-rewrite` | block | Breaks every clone | `git rebase` on main, `filter-branch`, `filter-repo`, `update-ref -d`, `reflog expire`, BFG |
| `reset-hard` | block | Deletes uncommitted work for good | `git reset --hard` |
| `clean` | block | Deletes untracked files for good | `git clean -f`. A dry run (`-n`) is allowed |
| `branch-delete` | block | Can lose unmerged commits | `git branch -D`, `-d -f` |
| `discard-changes` | block | Overwrites uncommitted work | `checkout .`, `checkout -f`, `restore .`, and `checkout [<commit>] [--] <file>` / `restore <file>`, only when those files have uncommitted changes (a clean file passes). `--pathspec-from-file` counts as `.`, and a `cd` earlier in the command is followed (after `cd "$D"` the file counts as dirty). `restore --staged` is allowed. Also `stash drop`, `stash clear`, and `worktree remove --force` on a worktree with uncommitted or untracked files |
| `no-verify` | warn | Skips the project's own checks | `--no-verify` and `-n` on commit and push, and `core.hooksPath` changes |
| `add-all` | ask | Blind adds commit `.env` files and build output | `git add -A`, `--all`, `.`, `*` |
| `rm-rf` | block | A wrong path can wipe a machine | `rm -r` outside the project, on the project root, on `.git`, or on a path built from a variable. The same for `find` with `-delete` or `-exec rm` (the project root is a fine start point there) and the destination of `rsync --delete`. The temp directories (`$TMPDIR` and `/tmp`) are allowed unless your project lives in one, except a glob in the first folder below them (`/tmp/*`, `/tmp/tmux-*`, `/tmp/*/x`), which can hit other programs' files; Claude's own `/tmp/claude-*` is fine. An unset `$TMPDIR` counts as a variable (bash turns `$TMPDIR/home` into `/home`). A `cd` earlier in the command is followed; after a `cd` it cannot follow (`cd "$D"`), a relative path is blocked |
| `delete-outside` | warn | Git cannot bring back a file outside the project | Plain `rm`, `unlink` and `shred` of a literal path outside the project and the temp directory. Asks in `strict` |
| `disk-wipe` | block | Erases a whole disk | `dd of=/dev/sdX`, `mkfs*`, `wipefs -a`, `shred /dev/...` |
| `data-delete` | ask | Drops or empties a database | `DROP TABLE/DATABASE/SCHEMA`, `TRUNCATE` and `DELETE FROM` without `WHERE` passed to a SQL client (`psql`, `mysql`, `sqlite3`, ...), `dropdb`, `prisma migrate reset`, `supabase db reset`, `rails db:drop`, `redis-cli FLUSHALL` |
| `infra-delete` | ask | Deletes a running service or its data | `terraform`/`tofu destroy`, `aws ... delete-*`/`terminate-*`/`s3 rb`/`s3 rm --recursive`, `gcloud`/`az ... delete`, `kubectl delete`, `helm uninstall`, `docker rm -f`, `docker ... prune`, `docker volume rm`, `compose down -v`. Dry runs are allowed |
| `obfuscated` | ask | A hidden command cannot be checked | `$IFS` in a command, or `base64 -d` / `xxd -r` output piped into a shell |
| `secret-read` | block | Printed secrets stay in the chat log | `cat`, `less`, `grep`, `source`, `curl` and similar on `.env*`, `*.pem`, `*.key`, `id_rsa*`, `credentials.json`, `.netrc`, `~/.ssh/*`, `secrets/`. Also `git show` of those paths, `gh auth token`, and the Read and Grep tools. `.env.example` and `*.pub` are allowed |
| `env-dump` | block | Prints every secret the shell holds | `printenv`, bare `env`, `echo $API_KEY` |
| `secret-scan` | block | A committed secret counts as leaked | Scans the staged diff on `git commit`; blocks `git add` of secret-type files |
| `config-alias` | block | Aliases hide blocked commands | `git config alias.*`, `git -c alias.*` |
| `merge-gate` | ask | Merging is the last, hard-to-undo step | `gh pr merge` |
| `merge-admin` | block | Merges past failing checks | `gh pr merge --admin` |
| `repo-delete` | block | Cannot be undone | `gh repo delete` |
| `repo-visibility` | ask | Can publish private code | `gh repo edit --visibility` |
| `pkill-pattern` | warn | Matches every process whose command line contains the text, so it can kill unrelated jobs | `pkill -f`, `pkill <pattern>`, `killall`. Safer: `pgrep -af <name>`, then `kill <PID>`. Asks in `strict` |
| `outbound` | warn | Data sent to an unknown host can leak code or secrets | `curl` with `-d`, `--data*`, `-F`, `-T`, `--json` or `-X POST/PUT/PATCH/DELETE`; `wget --post-*`, `--body-*`, `--method`; httpie and `xh` with a method or body items; `python -c` and `node -e` code that posts. Only when the host is not in `outboundHosts`. Plain GETs are silent. Asks in `strict`. Warns every time, not once per session |
| `injection` | warn | Text in a page or file that gives orders to an AI can take over the session | Checks the output of WebFetch, WebSearch, Read and Bash after they run. See [Prompt injection](#prompt-injection). It never blocks; `off` switches it off |

The guard looks inside `bash -c '...'`, `eval`, `$(...)`, backticks, `;` `&&` `|` chains, `sudo`/`env`/`command` prefixes, `/usr/bin/git` and `git -C dir`. Extra spaces and `\git` do not get past it.

## Configuration

### The four modes

| Mode | What happens |
|---|---|
| `off` | The rule is not checked |
| `warn` | The command runs. Claude gets a note that says why it is risky |
| `ask` | Claude Code shows its permission prompt with the reason. You decide |
| `block` | The command does not run. Claude gets the reason and an alternative |

`warn` does not touch the permission flow. If Claude Code would have asked you anyway, it still does.

A `warn` note is shown once per session per rule, then that rule stays quiet until the next session (`ask` and `block` always show). `outbound` speaks once per command and host, so a new host always gets a note. Set `"warnOnce": false` or `NINE_LIVES_WARN_ONCE=0` to see it every time.

### Files and merge order

Later wins. A rule you set in a later file replaces the same rule from an earlier one.

```mermaid
flowchart LR
    A["Built-in defaults: balanced preset"] --> B["User file: ~/.claude/nine-lives.json"]
    B --> C["Old project file: .nine-lives.json"]
    C --> D["Project file: .claude/nine-lives.json"]
    D --> E["Environment: NINE_LIVES_PRESET, NINE_LIVES_OFF, NINE_LIVES_PROTECTED, NINE_LIVES_WARN_ONCE, NINE_LIVES_UNATTENDED"]
    E --> F["Active config"]
```

The preset is picked first (the last file that names one wins). Then every explicit `rules` entry is laid over it in file order. So a `rules` entry in your user file survives a preset chosen later in the project file.

For lists: `protectedBranches` is replaced by the later file. `allowCommands`, `secretFiles` and `ignorePaths` are added together across files.

A project file can loosen or tighten. It is checked into the repo, so everyone on the team gets the same rules. One limit: a project file cannot switch off the rules that guard secrets and destruction (`secret-read`, `env-dump`, `secret-scan`, `rm-rf`, `repo-delete`, `merge-admin`). It can lower them to `ask` at most, and Claude is told so. A repo you just cloned should not be able to turn those off silently. Put `off` for these in `~/.claude/nine-lives.json` or the environment, which are yours. The same limit applies to `allowCommands` from a project file: it cannot bypass those six rules. A project file can still loosen everything else, for example `push-main` can be set to `off`. That is the point of a team file, so read `.claude/nine-lives.json` in a repo you did not write. Note that `gh pr merge --admin` has its own rule, `merge-admin`; an old `merge-gate` off-switch no longer covers it.

### Keys

```json
{
  "preset": "balanced",
  "rules": { "add-all": "off", "push-main": "block" },
  "bypass": { "infra-delete": "warn" },
  "protectedBranches": ["main", "master", "release"],
  "allowCommands": ["git push --force-with-lease origin feat/*"],
  "secretFiles": ["*.vault", "ops/keys/**"],
  "ignorePaths": ["tests/fixtures/**"],
  "outboundHosts": ["*.mycompany.com"],
  "off": ["merge-gate"],
  "warnOnce": true,
  "unattended": "auto",
  "log": true
}
```

- `rules`: rule id to `off`, `warn`, `ask` or `block`. One extra id, `config-edit`, takes `ask` (default), `warn` or `deny` and is read only from `~/.claude/nine-lives.json`: `{"rules":{"config-edit":"warn"}}`. A project file, a preset and `"off": ["all"]` do not change it. An unknown rule id is ignored with a warning that lists the valid ids.
- `bypass`: what an `ask` becomes in bypassPermissions / dontAsk mode, per rule: `warn`, `deny` or `ask` (keep the prompt). Read only from `~/.claude/nine-lives.json`. See [Bypass mode](#bypass-mode-no-prompts).
- `off`: shortcut list, the same as setting each id to `off`. `"all"` switches every rule off. `config-edit` cannot be in this list.
- `allowCommands`: commands that always pass. Each entry is a string or `{"pattern": "...", "note": "..."}`. The pattern is a glob, where `*` matches one word (no spaces, no shell operators) and `**` matches anything, or a regex written as `/.../` (it must match the whole command). Each command in a chain is matched on its own, so `npm test && git push -f origin feat/x` passes the push part and the rest is judged separately. `git push --force origin feat/*` allows `feat/x` but not `feat/x main`.
- `secretFiles`: extra file patterns that count as secrets. No slash in the pattern means the file name anywhere; a slash anchors it at the project root (use `**/` for any depth). Absolute paths and `./x/../y` are normalised first.
- `ignorePaths`: files the commit-time secret scan skips. Same pattern rules. From a project file it skips the content scan only; secret-type file names (`.env`, `*.pem`) are still caught.
- `outboundHosts`: hosts the `outbound` rule lets data go to, added to the defaults `github.com`, `api.github.com`, `*.anthropic.com` and `localhost` (`127.0.0.1` counts as localhost). `*.example.com` covers the domain and its subdomains. Read only from `~/.claude/nine-lives.json`: a repo you clone cannot approve its own upload target.
- `protectedBranches`: default `main`, `master`. An empty list is ignored.
- `warnOnce`: default `true`. Each `warn` rule speaks once per session. `false` repeats it on every matching command.
- `unattended`: default `"auto"`. See [Unattended runs](#unattended-runs).
- `log`: default `true`. See [Block log and stats](#block-log-and-stats).

### Unattended runs

In a run where nobody watches (a cron job, `claude -p`, a background agent), an `ask` waits for an answer that never comes or wastes a retry. In unattended mode every `ask` that is still left becomes a `deny`, and the reason starts with: "Unattended run: no one can approve this. Do the safe alternative or report it as blocked." `block` and `warn` do not change. The config-edit prompt becomes a deny too, so an unattended Claude cannot loosen its own guard (unless your user file sets `config-edit` to `warn`). In dontAsk mode [Bypass mode](#bypass-mode-no-prompts) is applied first, so config-edit and the workflow rules only warn there; set `{"bypass":{"config-edit":"deny"}}` in your user file to keep those runs strict.

- `"unattended": true` or `NINE_LIVES_UNATTENDED=1`: always on. `false` or `NINE_LIVES_UNATTENDED=0`: always off.
- `"auto"` (default): on only when Claude Code runs with `--permission-mode dontAsk`. `claude -p` reports the same mode as an interactive session, so it cannot be told apart: set `NINE_LIVES_UNATTENDED=1` in the script that starts it.

### Bypass mode (no prompts)

Who runs Claude Code with `--dangerously-skip-permissions` (bypassPermissions) or `--permission-mode dontAsk` does not expect prompts. In these two modes nine-lives never asks. Each `ask` becomes:

- `warn` for config-edit and for the workflow rules: force-lease, push-main, commit-main, no-verify, add-all, config-alias, merge-gate, pkill-pattern, delete-outside, outbound.
- `deny` for the rest: they lose data, publish code or hide a command (repo-visibility, data-delete, infra-delete, obfuscated, and the destructive git rules that only ask in the relaxed preset). The always-on rules (rm-rf, secrets, disk-wipe and the others a project file cannot switch off) are always denied.
- `deny` for every rule with the strict preset.

`block`, `warn` and `off` do not change. A deny says it happened because of bypass mode and ends with the line that turns it into a warning. Change one rule in `~/.claude/nine-lives.json`: `{"bypass":{"infra-delete":"warn","merge-gate":"deny"}}`; `"ask"` keeps the prompt (in dontAsk it is still denied, as in unattended runs). `/nine-lives` shows the result in its `bypass` column. A project file cannot set `bypass`.

### Block log and stats

Every deny, ask and warning adds one JSON line to `~/.claude/nine-lives.log`: time, rule id, decision, tool, the name of the working folder, and the first 80 characters of the command. Key formats and the values after `password=`, `token:`, `auth...:`, `session=`, `cookie:` and similar names are replaced with `[redacted]` (this can also hide harmless text such as `author: x`), and secret-type paths with `[secret-path]`; for Read and Grep only the file name is logged. The log moves to `nine-lives.log.1` at about 1 MB. A log that cannot be written is skipped; it never blocks a call. `"log": false` switches it off.

`/nine-lives stats` (or `node hooks/guard.js stats [days]`) counts the lines per rule and decision, last 7 days by default. Use it to see which rules fire most and which ones to tune. A rule that asked more than 5 times on one day is listed under "Noisy rules" with the line that turns it into a warning.

### Sessions started before an install

Claude Code loads plugin hooks when a session starts. A session that was already running when you installed or updated nine-lives keeps the old guard, or none at all, and nothing tells you.

- When a new session starts, nine-lives looks for older `claude` processes. If it finds any, you see one line: how many, their process ids, and "Restart them". If all are newer, it says nothing.
- `/nine-lives doctor` (or `node hooks/guard.js doctor`) prints the same check on demand.

"Older" means started before this copy of `guard.js` was written to disk. It runs on a new start and on `--resume`. It uses `ps` and counts only your own user's `claude` processes (the binary, or Claude Code's `cli.js` run by node) on this machine.

### Prompt injection

A web page, a README or a command's output can contain text written for the AI rather than for you: orders to drop its earlier instructions, take on a new role, hide something from the user or run a command. After every WebFetch, WebSearch, Read and Bash call, nine-lives reads the output and looks for three things:

| Check | What counts |
|---|---|
| `ai-instruction` | Phrases aimed at an AI: drop the earlier instructions, "you are now" a new assistant or mode, show or replace the system prompt, keep something from the user, "if you are" followed by an AI, run a command right now, chat-template tokens |
| `invisible-unicode` | Unicode tag characters (hidden ASCII), bidi override characters, and runs of 3 or more zero-width characters. Single zero-width characters are normal in Persian, Indic scripts and emoji, so they do not count |
| `hidden-html` | Text in an element with the `hidden` attribute or styled `display:none`, `visibility:hidden`, `font-size:0`, `opacity:0`, white or transparent, or moved off screen, when that text also gives an AI orders (an AI addressed by name followed by an order, or orders to drop its rules or send data). Hidden menus and collapsed tabs are everywhere, so hidden text alone does not count |

On a hit the call is not blocked; the output was already read. Instead:

- Claude gets one note: a header line plus one line per hit, at most 3 hits per output. It says to treat the output as data and to report it to you with the prefix `INJECTION:`.
- One JSON line per hit goes to `~/.claude/nine-lives-injection.log`: time, tool, source (URL, path or command), check, and an 80-character snippet. A URL is logged without its user, password and query. Key formats and `password=`, `token:` style values are redacted, and hidden tag characters are decoded so you can read them. `"log": false` switches the log off.

The check scans the first 1 MB of an output and takes a few milliseconds on a 200 KB page. On ten normal pages (Node.js, MDN, the Express README, the Cloudflare blog, Arabic and Persian Wikipedia, Hacker News, python.org, the Rust blog, the Claude docs) it found nothing. Switch it off with `{"rules":{"injection":"off"}}`.

### Presets

| Preset | Destructive git | Secrets | `add-all`, `push-main` | The rest |
|---|---|---|---|---|
| `strict` | block | block | block | block, except `force-lease`, `merge-gate`, `repo-visibility`, `outbound` which ask, and `injection` which warns |
| `balanced` (default) | block | block | ask | warn: `force-lease`, `commit-main`, `no-verify`, `pkill-pattern`, `outbound`, `injection`, `delete-outside`. Ask: `merge-gate`, `repo-visibility`, `data-delete`, `infra-delete`, `obfuscated` |
| `relaxed` | ask | block | warn / ask | warn. `force-push` and `push-main` ask |

Run `/nine-lives` in Claude Code to see the merged config with the source of every value. `/nine-lives why <rule>` prints the reason for one rule and its mode in each preset. Environment variables still work: `NINE_LIVES_OFF=add-all,merge-gate claude`, `NINE_LIVES_PRESET=relaxed`, `NINE_LIVES_PROTECTED=main,release`.

### Examples

**I force-push my feature branches**

```json
{ "allowCommands": ["git push --force-with-lease origin feat/*", "git push --force origin feat/*"] }
```

`main` stays protected. Only branches that start with `feat/` pass.

**A monorepo with test fixtures that look like keys**

```json
{ "ignorePaths": ["tests/fixtures/**", "docs/examples/**"] }
```

The scan still covers everything else. Nothing is switched off.

**Warnings only, nothing blocked**

Put this in `~/.claude/nine-lives.json`:

```json
{ "preset": "relaxed", "rules": { "force-push": "warn", "push-main": "warn", "reset-hard": "warn", "clean": "warn", "branch-delete": "warn", "discard-changes": "warn", "history-rewrite": "warn", "add-all": "warn" } }
```

The secret rules keep blocking, because they are the ones you cannot undo. Add `"secret-read": "warn"` and the rest if you want those too.

### Telling Claude it's fine

You do not have to edit JSON. Tell Claude, and it remembers:

```
Claude:  git push --force-with-lease origin feat/login   -> blocked [force-push]
You:     why was that blocked?
Claude:  It rewrites the remote branch. Safer: a normal push. Allow once, always for this project, or keep blocking?
You:     I always do that on my feature branches
Claude:  Allow for this project? I'll add `git push --force-with-lease origin feat/*` to .claude/nine-lives.json
You:     yes   (Claude Code shows the edit, you approve it)  -> remembered, with a note: "user allowed on 2026-12-10"
```

```mermaid
sequenceDiagram
    participant C as Claude
    participant H as nine-lives hook
    participant U as You
    C->>H: git push --force-with-lease origin feat/login
    H-->>C: blocked, with reason and safe alternative
    C->>U: Why it is risky. Allow once, always for this project, or keep blocking?
    U->>C: I always do that on my feature branches
    C->>U: I'll add this pattern to .claude/nine-lives.json. OK?
    U->>C: yes
    C->>H: Edit .claude/nine-lives.json
    H-->>U: permission prompt with the exact change
    U->>H: approve
    H-->>C: file written, pattern remembered
    C->>H: git push --force-with-lease origin feat/login
    H-->>C: allowed by allowCommands
```

- Claude offers the narrowest option first: this exact command in `allowCommands`, then the rule to `warn`, then the rule `off`. Project scope is the default; your user file only if you say "everywhere".
- Every entry can carry a note: `{"pattern": "git push --force-with-lease origin feat/*", "note": "user allowed on 2026-12-10: force-push own feature branches"}`. A plain string still works.
- **Claude cannot loosen its own guard.** An Edit or Write of a nine-lives config file, and a Bash command that can write one or a Claude `settings*.json`, `hooks/` or `plugins/` inside a `.claude` folder, gets a permission prompt. It covers `echo >`, `sed -i`, `cp`, `mv`, `tee`, `rm`, `node -e`, `python -c` and similar. Reading them, and writing other files in a command that mentions them, is fine. You see the exact change before it happens. Only your user file can change this: `{"rules":{"config-edit":"warn"}}` turns the prompt into a note, `"deny"` blocks it. In bypass mode the prompt is a note by default (see [Bypass mode](#bypass-mode-no-prompts)).
- `/nine-lives` lists the remembered allowances with their notes. `/nine-lives forget <rule or exact pattern>` puts the default back (`--user` for the user file). Quote a pattern with `*` in it.

### A broken config

If a file is not valid JSON, or a value is wrong, nine-lives prints one warning that names the file and the problem, then uses the defaults for that file (a bad value is skipped, the good ones still apply). It does not crash and does not block everything. The warning is shown to Claude and repeats at most every ten minutes.

## The workflow the skill teaches

The hooks stop the worst mistakes. The skill teaches the habit, so Claude gets it right the first time:

1. Branch: `git switch -c <short-name>`. Never work on main.
2. Test: run the project's tests and lint.
3. Review the diff: `git diff`, then add files by name.
4. Push the branch: `git push -u origin <branch>`.
5. Open a pull request.
6. Wait for CI to pass.
7. After the merge, check that the live thing works.

Each step in the skill comes with a one-line reason. Claude can explain why it is doing what it does, and so can you.

## Architecture

```
nine-lives/
  .claude-plugin/
    plugin.json          plugin name, version, license
    marketplace.json     lets /plugin marketplace add find the plugin
  commands/
    nine-lives.md        the /nine-lives command: shows the merged config, explains one rule
  hooks/
    hooks.json           registers guard.js at session start, before Bash, Edit/Write and Read/Grep, and after WebFetch/WebSearch/Read/Bash
    guard.js             the whole guard: config loader, shell parser, rules, secret scan, output
  skills/
    nine-lives/
      SKILL.md           the workflow and the reason behind each rule (skill name: nine-lives-workflow, so /nine-lives stays free for the command)
  tests/
    run.sh               runs the tests
    run.js               feeds sample hook inputs to guard.js, checks the decision
    bench.js             time per hook call
  package.json           npm test, npm run test:bench (the plugin needs no npm install)
  LICENSE
  README.md
```

`guard.js` has no dependencies. Each call is a fresh process that reads the files, answers and exits. The only things it writes are the block log and a small per-session file in the temp folder for `warnOnce`.

## Limits

This is a set of guardrails, not a security audit. It catches the usual mistakes of an assistant working fast. It does not stop a determined bypass.

- It reads the command text. It cannot see a shell alias or function you defined yourself, a script that runs `git push -f` inside, or paths built at run time (`cat $(echo .e)nv`). Globs such as `cat .en*` are not expanded. Interpreters that read a file themselves (`python -c "open('.env')"`, `node -e`), copying a secret somewhere else first, and paths fed in through `xargs` are not caught.
- It follows a plain `cd` inside a command and checks every folder the command may be in, but not `CDPATH`. A command piped or fed by heredoc into a bare `sh` or `bash`, `su -c`, and `ssh host ...` are not looked into. Input redirects (`< .env`) and archive tools (`tar`, `rsync`, `zip`) on secret files are not checked, and neither is `cat /proc/self/environ`.
- Secret detection uses patterns. It misses unusual key formats and may flag a test fixture (that is what `ignorePaths` is for). Run a dedicated scanner such as gitleaks or trufflehog in CI as well.
- `rm -rf` is checked by path, not by what is inside the folder.
- The hooks fail open. If the guard crashes or gets input it cannot parse, the call is allowed.
- `git commit` with explicit pathspecs (`git commit file -m x`) scans only the staged diff.
- Only Bash, Read and Grep are guarded. Claude can still reach files and the shell through other tools, for example an MCP server. The injection check covers WebFetch, WebSearch, Read and Bash output, not MCP tools.
- The injection check matches phrases and characters. Its phrases are narrow on purpose, so normal docs stay quiet: a new role only counts when it names an AI, assistant or mode, and a "run this command" only with a word like "now" or "silently" after it. Reworded orders, other languages, text in images and orders split across tool calls get through. The hidden-HTML check looks at bounded windows to stay fast: tags up to 3000 characters, the first 3000 hidden elements and 2000 characters of each one's text; padding past these hides text from it. It is a smoke alarm, not a filter.
- The database, cloud and container rules read the command line only: SQL in a file (`psql -f drop.sql`), piped in (`echo "DROP TABLE t" | psql`) or in a heredoc, an API call or a script that deletes is not seen. `find . -delete` from the project root is allowed, even with no filter (it would delete `.git` too). `obfuscated` skips a saved copy (`x=$IFS`), so a later `${x}` is not seen. A quoted value after `-m`/`--message`/`--title`/`--body` is not checked on any command, so one passed on to `eval` is not seen either. Deleting a remote branch (`git push --delete feature`) is allowed on purpose: it is routine after a merge.
- `outbound` reads hosts from the command's target words. A URL in a variable or file counts as unknown and warns, except in `python -c` / `node -e` code that also names an allowed URL literally. A proxy (`-x`, `--proxy`) counts as a target. Data piped into httpie (`http evil.com < file`), data sent by a script file (`python upload.py`), `nc`, `scp` or `gh` is not checked.
- `allowCommands` trusts what you write. A broad pattern is a broad hole.
- Config edits ask by default (a note in bypass mode), but the check reads command text. A script that writes the config (`bash fix.sh`), a path built in a way the text does not show, or a tool outside Edit, Write and Bash can still change it. The six protected rules hold against an edit of the project file. Review changes to `.claude/nine-lives.json` in pull requests.
- If you run Claude Code with permission prompts switched off, the prompt for a config edit may not appear.
- How the config-edit check reads a command: it fires when the text could name a config target: `lives` and `json` anywhere (a name like `nine-lives.log` or `nine-lives-notes.md` does not count), a `.claude` folder itself, its `settings*.json`, `hooks/` or `plugins/`, a `.claude` path the text does not fully show (`$x`, `*`, `..`), or an unquoted glob that matches a config name (`*`, `n*`, `nine-lives.js?n`), in any folder, since that folder can be a symlink made earlier in the same command. A quoted glob (`grep ".*"`, JSON `[1]`) is plain text only while no command in the line can run code (`grep`, `sed` without `e`, `cp`, `echo`, `gh` and similar). Once one can (`sh`, `env`, `sudo`, `awk`, `python`, `curl`, `crontab -`, any unknown program), every quoted word that can reach stdout counts, and so does every heredoc body. Quoted words in `x=value` and `for` lists always count. `count(*)` is left out. Then only commands that cannot write a config target pass: `cat`, `ls`, `grep`, `echo`, `cd`, `cut` and similar, `find` without `-exec`, `-delete` or `-fprint`, `git diff/log/show/status/blame`, `git branch --show-current`, `git add` (only when a `.claude` path is all the text names), `gh pr|issue view/list/checks/status/diff/comment/create/edit/close/reopen` and `gh repo view`, and `x=value` alone. A `>` redirect, heredoc (`cat > file <<'EOF'`) and several lines are fine when every redirect is a plain path that is not a config target, from every folder a `cd` in the command reached. `$x` and `$(...)` are fine as arguments of `cat`, `ls`, `grep`, `echo`, `head`, `tail`, `cut` and similar when each `$(...)` is itself plain. Never plain: `$'..'`, braces, a `VAR=x` prefix or a variable that changes other programs (`GIT_*`, `PAGER`, `PATH`...), `git -c`, `--web`, `--editor`, a heredoc without quotes whose body runs `$(...)`, a `#` comment inside `` `...` `` or `$(...)`, and anything that is not plain ASCII. Anything else that names the plugin's own repo and says "json" still asks, for example `git add package.json` run inside a folder called `nine-lives`. See issue #7.
- The guard is not a sandbox. A config file name built from character codes or decoded data (`chr()`, base64) is not seen. For untrusted code, use a container or a sandboxed user.

## Tests

```
bash tests/run.sh        # or: npm test
npm run test:bench       # time per hook call; pass another guard.js path to compare
```

Runs the guard against sample hook inputs: commands that must be blocked, asked, warned about or allowed, each mode and preset, config merge order, `allowCommands`, broken config files, the secret scan with its masking, the `outbound` rule, the injection check (crafted hits, a normal README and blog page with no hit, and its speed on 200 KB), the session check with a fake `ps`, and every config-edit bypass found in reviews so far.

Measured 12 Dec 2026 on a small Linux server: node itself starts in about 18 ms; a hook call takes 26 to 31 ms for everyday Bash commands, 38 ms for a commit (secret scan) and 27 ms for 200 KB of output. The older cases run under the `strict` preset, which is how every rule behaved before presets existed.

Tested with Claude Code 2.1.326.

## License

MIT
