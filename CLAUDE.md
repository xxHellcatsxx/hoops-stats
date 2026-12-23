# Working on Hoops

- Every change gets a new version, however small (Mike's rule). Use plain semver like 1.1.0: patch for a fix, minor for something new, major when Mike has to do something. Set it in both `app/VERSION` and `package.json`, and add a line to `CHANGELOG.md`. The build refuses a version another commit already used.
- No npm packages. Run `npm test` before pushing; add checks to `test/smoke.mjs` for what you change.
- Never change the database in a way that loses data; schema upgrades save a copy first (see `app/db.js`).
- Pushing to `main` publishes the image TrueNAS pulls (`latest`, the version, major.minor) and tags the commit `v<version>`.
