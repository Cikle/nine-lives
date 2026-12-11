---
description: Show the active nine-lives rules, remembered allowances and where each setting comes from. "/nine-lives why <rule>" explains one rule. "/nine-lives forget <rule or pattern>" restores the default. "/nine-lives stats [days]" counts denies, asks and warnings per rule. "/nine-lives doctor" lists claude sessions that started before this install and run an older guard or none.
argument-hint: "[why <rule> | forget <rule or exact pattern> [--user] | stats [days] | doctor]"
allowed-tools: Bash(node:*)
---

Below is the output of the nine-lives config command, run in this project. Show it to the user as it is.
Then, in two or three lines, explain how to change a rule: tell Claude in chat ("allow that", "why was that blocked?"),
or edit `.claude/nine-lives.json` (this project) or `~/.claude/nine-lives.json` (all projects).
Do not edit any nine-lives file unless the user says yes in chat. Every such edit shows a permission prompt.

!`node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.js" config $ARGUMENTS`
