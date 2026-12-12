#!/usr/bin/env bash
source ./lib/common.sh
. /etc/profile

LIMIT=10

build() {
  local x="$1"
  echo "x  y"
  make -j4 "$x"
}

function with-dash {
  git status
  lib::build arg
}

lib::build () {
  cat <<EOF2
line one
  line two
EOF2
  inner() { true; }
}

function ordinary() { ls; }
