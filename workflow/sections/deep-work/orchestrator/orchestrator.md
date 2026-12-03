# Orchestrator agent instructions

## Ownership and handoff

ORCHESTRATOR owns wave planning, scheduling, moves between task lists, and archival of independently verified tasks. ORCHESTRATOR hands the wave schedule and assigned task IDs to the [Worker](../worker/worker.md) for implementation.

## Folder structure

Use the [folder structure guide](../folder-structure.md) to find the intake queue, active and shelved tasks, archives, and review records.

## Orchestration workflow

1. [Archive completed tasks](archive-completed.md) in their wave files.
2. [Plan independent waves](plan-the-work.md) for parallel work.
3. Hand off to the [Worker](../worker/worker.md) to complete every task in every wave in [ACTIVE.md](../../../work/ACTIVE.md).
