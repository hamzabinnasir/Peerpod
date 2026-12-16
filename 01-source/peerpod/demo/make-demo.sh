#!/usr/bin/env bash
# Builds the self-contained Peerpod demo into demo/site/ (static files, no server needed).
set -euo pipefail
cd "$(dirname "$0")"
node build.mjs
( cd .. && rm -rf dist-demo && EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_API_URL=https://demo.peerpod.local npx expo export --platform web --output-dir dist-demo )
rm -rf site && mkdir -p site/demo
mkdir -p site/js
cp ../dist-demo/_expo/static/js/web/*.js site/js/
cp -r ../dist-demo/assets ../dist-demo/favicon.ico site/
cp dist/* site/demo/
cp ../assets/logo-stacked.png site/demo/logo-stacked.png
bundle=$(cd site && ls js/*.js | head -1)
# Make asset paths relative so the demo works from any folder or host.
sed -i 's#"/assets/#"./assets/#g' site/$bundle
cp web/index.html site/index.html
sed "s#__APP_BUNDLE__#./$bundle#" web/app.html > site/app.html
echo "Demo built in demo/site (open site/index.html through any static web server)."
