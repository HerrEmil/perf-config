# Seven-day release check

Run this composite action after setting up the package manager and Node, before
any install. Pin the action to the reviewed commit. It puts the guarded
commands on the path for subsequent Ubuntu steps. Use `check-locks: 'true'`
to check every tracked npm, Yarn Classic and pnpm lock and dry-run PyPI
requirements even in jobs that do not install anything.

The check reads npm lockfiles v2/v3, Yarn Classic v1 and pnpm v9. It checks
exact registry versions including dev, optional and nested dependencies before
install scripts run. Unavailable registry data stops the install. New resolutions
use npm's date cutoff, pnpm's 10,080-minute minimum and a temporary loopback
metadata filter for Yarn Classic. No package is downloaded by the checker.
The filter only requests public npm metadata and leaves tarballs on npm.

Pass `URGENT_SECURITY_FIXES` in the action's environment for a reviewed fix.
Use exact npm identifiers separated by commas, such as `example@1.2.3`.
Each dependency needs its own exception. Remove the variable after the fix
ages out. Missing dates and non-exact selectors still fail. For pip 26.1+
use a reviewed wheel URL with its SHA-256 for the individual fix and keep
the cutoff for the rest of the graph.

The policy covers registry packages. Git repositories, local source trees,
system packages and the package manager binaries themselves have separate
release mechanisms. The local launchers require Node 20 or newer. Run the
unit tests with Node's test runner on `release-age/check.test.mjs`.
