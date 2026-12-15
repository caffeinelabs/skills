---
name: shortening-motoko-migration-chains
description: >-
  Shorten a Motoko enhanced migration chain that has grown too long to build
  or install: fold migrations the deployed canister hasn't applied yet into
  one, or squash the history it applied into its last applied migration. Load
  when a chain is too long, or when someone wants to trim, prune, squash, or
  drop old migrations or set mops `build-limit`.
version: 0.1.0
compatibility:
  toolchain:
    moc: ">=1.16.0"
  mops:
    core: ">=2.5.0"
caffeineai-subscription: [none]
---

# Shortening Motoko migration chains

Every fresh install replays the whole chain, so a chain that only grows eventually stops building or installing (`troubleshooting-motoko-migrations` explains why). Two procedures shorten it:

- **Fold pending migrations**, the ones the deployed canister hasn't applied yet, into one file.
- **Squash applied history** into the canister's last applied migration.

On Caffeine, the Caffeine AI's `rebase_migrations` and `squash_migrations` tools set up these changes, and Caffeine checks the result: call the tools, or follow the answer they gave, instead of doing either by hand. A Caffeine agent without those tools asks the user to request it in the Caffeine AI chat.

## How the runtime reads a shortened chain

- A canister records the name of the last migration it applied. On upgrade, the runtime looks up only that name in the new chain and runs the files after it. Files before it are never compared, so a canister skips everything up to that name, however that part of the chain changed.
- If that name is missing from the new chain, the upgrade traps with `Memory-incompatible program upgrade` (`IC0503`). The canister keeps its old version and its data.
- A fresh install runs every file, so the shortened chain must still build the full state from `{}`.

## Never trim the oldest files

mops `build-limit` and moving files out of the chain directory both leave the oldest migrations out of the wasm while the rest of the chain still needs them. The trimmed wasm passes `mops check` and upgrades canisters that already applied the missing files, but it can never fresh-install, and the failure can surface long after the build. M0268's message says the oldest migrations may be trimmed; don't. A squash deletes them only after rewriting `L` to build the full state from `{}`. Raising or dropping `check-limit` doesn't shorten anything either: it only changes how many pending migrations `mops check` accepts.

## Fold pending migrations

A migration is pending for a canister until that canister applies it. `migrating-motoko-actors` covers the usual case: merge every pending file into the newest one, keep its name, and delete the others. With several canisters, such as a staging canister that applied a migration production hasn't:

1. **Check against the canister you fold for**, usually production: its `.most` is the baseline, and every file after its last applied migration is pending.
2. **Merge the pending files** into the newest one and delete the others. `mops check` then reports one pending migration.
3. **Handle the other canisters.** One that applied all the folded files has the kept name as its last applied migration, so it skips the merged file and keeps its data. One that applied only some of them would trap on the upgrade: upgrade it first to the unfolded build, so it applies them all, or reinstall it, which resets its data.

## Squash applied history

`L` is the last migration the deployed canister applied: the last entry in the chain of its `.most`, the baseline that `[canisters.<name>.check-stable].path` names. If the project has no such baseline, get the deployed canister's `.most` before you squash: nothing else checks the squash against the deployed history. The squash keeps the name `L`, rewrites `L` as one migration from `{}` to the full stable state with fresh-install values, deletes every older file, and leaves later files unchanged.

- The deployed canister finds `L`, skips it, runs any later files, and keeps its data.
- A fresh install runs `L` from `{}`, which ends in the state the deployed history produced, and then runs any later files.
- Every canister you upgrade must have applied `L`, so its last applied migration is `L` or a later file. One still behind `L` traps on the upgrade: upgrade it first to the version the baseline came from.
- A squash under any other name makes every upgrade trap.

### Steps

1. **Collapse the baseline.** Replace the chain in the deployed `.most` with one entry, `L`, typed from `{}` to a record of every field in the actor section: drop `stable` from each field and keep `var` where the actor section has it. Keep the `type` definitions and the actor section as they are. This is the signature the canister records once the squash deploys. If you abandon the squash, restore the old baseline with it.
2. **Work out each field's fresh-install value from the chain.** A fresh install runs every file up to `L` from `{}`, so trace each field from the migration that adds it through every later one that changes it, up to `L`. A transform of a collection that is still empty leaves it empty, so most collections start empty. Carry over values the chain seeds, such as default roles. Where the chain computes a value at install time, such as `Time.now()`, the canister's own principal, or randomness, copy the expression, not a value. In a converted project, a field that the first migration only passes through starts from its initializer in the last legacy version.
3. **Rewrite `L`** as a migration that takes `{}` and returns every field with its fresh-install value. Copy the type definitions it needs, and import only `mo:core` and the packages the chain already imports. For package state, call the same package function the chain called. Have the new `L` verified like any other migration function.
4. **Delete every file before `L`** from the chain directory, and leave later files unchanged. The old files stay in version control history.
5. **Check with `mops build`**, after removing any `build-limit` from `mops.toml`. It then compiles the whole chain against the collapsed baseline, and M0268 fails it unless `L` takes `{}` and produces every field at its type. `mops check` isn't enough: with `check-limit`, it skips `L` whenever a later file follows. Never demote M0268.
6. **Verify on a local replica** through the app's own queries:
   - A fresh install of the squashed build answers them the same way as a fresh install of the unsquashed build, when that still installs. For a converted project, that means the last legacy version upgraded to the unsquashed build. Values that timers fill after install, or that the chain computes at install time, can differ.
   - A canister that applied the full history and holds data answers them the same way before and after the upgrade to the squashed build. If the full chain no longer installs, install an older version whose chain still does, add data, and upgrade it to the deployed version first.

Never edit or rename `L` again: every fresh install starts from it. After the squash, a converted project's chain starts from `{}`, so its fresh installs no longer need the legacy version first.

### Example

The deployed `.most` records two applied migrations, and `L` is `20260201_000000`. The collapsed baseline:

```text
// Version: 4.0.0
{
  "20260201_000000" : {} -> {var companyName : Text; var nextInvoiceId : Nat; var notes : [Text]}
}
actor  {
  stable var companyName : Text;
  stable var nextInvoiceId : Nat;
  stable var notes : [Text]
};
```

Delete `20260101_000000.mo`, and rewrite `20260201_000000.mo`:

```motoko
module {
  type NewActor = {
    var companyName : Text;
    var nextInvoiceId : Nat;
    var notes : [Text];
  };

  public func migration(_old : {}) : NewActor {
    {
      var companyName = "";
      var nextInvoiceId = 1;
      var notes = [];
    };
  };
};
```
