#!/usr/bin/env bash
# bail on the first error or unset variable, a half updated rules folder is worse than none
set -euo pipefail

cd "$(dirname "$(dirname "$0")")"

mkdir -p rules/general

# download to a .tmp file and only move it over the real one when it worked,
# so a dropped connection can't leave you with an empty easylist
fetch() {
    local url="$1"
    local destination="$2"
    local temporary="${destination}.tmp"

    curl \
        -fsSL \
        --retry 3 \
        --retry-delay 2 \
        --connect-timeout 15 \
        --max-time 120 \
        "$url" \
        -o "$temporary"

    # curl can "succeed" with an empty body (captive portals do that). treat as failure.
    if [ ! -s "$temporary" ]; then
        rm -f "$temporary"
        echo "Failed to download $destination" >&2
        exit 1
    fi

    mv "$temporary" "$destination"
}

fetch \
    "https://easylist.to/easylist/easylist.txt" \
    "rules/general/easylist.rules"

fetch \
    "https://easylist.to/easylist/easyprivacy.txt" \
    "rules/general/easyprivacy.rules"

fetch \
    "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1" \
    "rules/general/peter-lowe.rules"

# regenerate the typescript from the new lists
npm run build
