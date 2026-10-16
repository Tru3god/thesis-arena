# Pinned CI toolchain

All three escrow workflows use `scripts/install-solana-tools.sh`. It downloads the official **Agave v4.1.2** Linux x86_64 release archive from GitHub, verifies SHA-256 before extraction/execution (including cached archives), and registers only that release's bin directory. It does not use a floating installer or change the contract tool version.

Official release: https://github.com/anza-xyz/agave/releases/tag/v4.1.2

Asset: `solana-release-x86_64-unknown-linux-gnu.tar.bz2`

SHA-256 reported by the official GitHub release asset metadata:

```text
5991d027a686eb419a709a479178b33eb83501e8a2bfbf599a81a286bfcbf770
```

The archive reports `solana-cli 4.1.2`, bundled `cargo-build-sbf 4.1.0`, and platform-tools v1.54. The cargo-build-sbf version is the one shipped inside the pinned official release, not a new version selection.

## Recover the failed acceptance run

Run `38834892370` stopped at the installer URL with HTTP 403 / curl exit code 22. The build, VM verification and signed acceptance stage were skipped. No award proposal or token transaction was executed by that run.

After merging the installer fix, start a **new** “Test research bounty on devnet” workflow run from **main**, stage **propose**, confirmation **TEST_USDC_ONLY**. Re-running the old failed job uses its old workflow revision and can hit the same blocked installer URL. Do not run fund-submit again. Original review/appeal timing remains unchanged.

The local installation test validates the actual archive checksum and executable versions. The negative test rejects a corrupt cached archive before extraction or PATH registration. CI still needs to build and verify the unchanged program, and a new manual acceptance run is required to confirm the on-chain proposal stage.
