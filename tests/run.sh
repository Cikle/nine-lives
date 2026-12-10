#!/usr/bin/env bash
# Run all guard tests. Needs node and git, nothing else.
exec node "$(dirname "$0")/run.js"
