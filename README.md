# Hemograph

A real-time browser chart engine built with Blood. [Demo](https://hemograph.dev/) · [Developer guide and agent instructions](https://hemograph.dev/docs/)

Install or upgrade the latest stable SDK in your web app.

```sh
npm install https://hemograph.dev
```

Import `createChart` from `@anarkidev/hemograph`. See the [quickstart](sdk/README.md) for a working example. If a proxy removes npm request headers, use `npm install https://hemograph.dev/latest.tgz`.

For reproducible CI, pin the release and commit your lockfile.

```sh
npm install https://hemograph.dev/downloads/anarkidev-hemograph-0.1.0.tgz
```

Both the domain and latest.tgz can change between releases. A lockfile for an earlier archive may fail an integrity check. Review the installed version and lockfile when upgrading.

## Release checks

Build the site with `sh publish.sh`. The build verifies the archive against `sdk/package.json` and copies it to `dist/latest.tgz`. For a new release, bump the stable SDK version, run `node sdk/pack.mjs`, update the pinned examples and commit the new archive. Retain all previous releases.

After deployment, run `sh sdk/check-install.sh` to check the homepage, share metadata, npm redirects, archive bytes and a clean install. Pass `--archive` to test the direct alias independently of the redirect.

## Interface verification

The site uses Anarki Design 0.8.0. From the repository root, run `npm ci` and `npm test`. This checks the authored interface, builds the static site, validates both public page heads and checks the shipped assets against the installed package. The static host uses the checked-in copies of the shared styles, script and Archivo files.

Run `node verify-assets.mjs --live` after deployment to compare the public HTML, icons, manifest and previews with the build. See [the interface instructions](AGENTS.md) for reference mapping and interaction checks.
