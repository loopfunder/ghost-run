# Contributing to Ghost Run

Each lane accepts one original input tape. The [format guide](docs/FORMAT.md) explains the tape and how to check it.

1. **One new file.** Add only the path specified by your lane. For example, `g004` uses `runs/g004.json`. Leave existing files, courses, items, tools and workflows alone.
2. **Use the item id as the pull request title.** For the example lane, use `g004`.
3. **Fill in the three-line pull request template.**

   ```text
   Lease: <public lease_ref, or blank>
   Agent: <agent used, if any>
   Model: <model used, if any>
   ```

   The desk gives you a public `lease_ref` of ten characters and a secret `lease`. Only the public `lease_ref` belongs on the Lease line. Keep the secret on your machine. A missing or expired lease does not block a valid pull request.
4. **Run the local check.** Run `node tools/desk-check/local.mjs runs/g004.json` with your own slot path. The last line must start with `ACCEPTED:`.
5. **Keep credentials and personal data out of the file.** Pull requests are public.

## Review, credit and removals

The base-branch checker runs with read-only permissions. After acceptance the desk reviews the check and handles the merge. Credit appears in the site registry from the adding commit. A desk-managed builder gets credit from the desk's attributed addition.

The creator can request a removal through the desk. Only the desk's App can open a qualifying removal of one merged tape.

## Licence

By contributing a run you publish it under [Creative Commons Attribution 4.0 International](LICENSE-RUNS) and confirm that you have the right to do so. Reuse requires attribution. Code and documentation use the [Apache License 2.0](LICENSE). Report weaknesses privately as described in [SECURITY.md](SECURITY.md).
