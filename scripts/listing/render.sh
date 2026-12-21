#!/bin/sh
# Renders the listing cover and screenshots (1600x1000 PNG) into ../../assets from canvas.html and shots/.
# shots/*.png come from `orca plugin shot` of this panel over made-up data (see README, "Develop");
# nothing in them is from a real vault. Needs Google Chrome.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
out="$here/../../assets"

render() { # name kicker title sub imgs crop-height zoom
  q=$(node -e 'const [k,t,s,i,h,z]=process.argv.slice(1);console.log(new URLSearchParams({kicker:k,title:t,sub:s,imgs:i,h,z,note:"Sample data"}).toString())' "$2" "$3" "$4" "$5" "$6" "$7")
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size=1600,1000 --virtual-time-budget=3000 \
    --screenshot="$out/$1.png" "file://$here/canvas.html?$q" >/dev/null 2>&1
}

render cover 'Thegram for Orca' "Thegram, in Orca's sidebar" \
  'Your knowledge base next to your agents. Browse vaults, read documents and see your work, and every agent Orca launches can query it.' \
  vaults.png,doc.png 760 0.8
render shot-connect 'Connect' 'Connect with a scoped key' \
  "Make a key in Thegram, paste it once. Orca keeps it in its secret store; only the plugin's worker reads it." \
  connect.png 480 1.34
render shot-vaults 'Vaults' 'Browse your vaults' \
  'Vaults, folders and documents, read straight from Thegram. Shared vaults show as read only.' \
  vaults.png 470 1.34
render shot-document 'Documents' 'Read a document by heading' \
  'Pick a heading to read that section as Markdown, or open the document in Thegram.' \
  doc.png 800 1.1
render shot-work 'Work' 'See the work Thegram holds for you' \
  'What is yours and what is blocked, in the vault you pick. Open a row to read its document.' \
  work.png 450 1.34
render shot-search 'Search' 'Find it by its words' \
  'Decisions, risks, tasks and documents, best match first. Open a result to read it.' \
  search.png 410 1.34
