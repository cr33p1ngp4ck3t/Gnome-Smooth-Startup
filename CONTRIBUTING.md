# Contributing

Contributions, bug reports, and distro compatibility feedback are welcome!

## Verification Checklist

Before opening a pull request, run:

```bash
# 1. Python unit tests for smooth-startup-prep
python3 -m unittest discover -s tests -v

# 2. Shell script syntax checks
bash -n scripts/install.sh
bash -n scripts/uninstall.sh

# 3. Metadata JSON & JS syntax checks (Node 20+ or GJS)
python3 -m json.tool extension/smooth-startup@local/metadata.json >/dev/null
for f in extension/smooth-startup@local/*.js; do
  node --check "$f"
done
```

## Safe Local Testing

You can preview what `smooth-startup-prep` would stage without modifying GSettings:

```bash
./bin/smooth-startup-prep --dry-run
./bin/smooth-startup-prep --restore --dry-run
```

## License

All contributions are licensed under the [MIT License](LICENSE). Please keep `SPDX-License-Identifier: MIT` headers on source files.
