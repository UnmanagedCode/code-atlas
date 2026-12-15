# code-atlas target-side helper. Run through opsInvocation (src/store/opsScript.js): the BOOTSTRAP reads this script's lines from stdin and evals it, so $0 = code-atlas, $1 = <op>; for write, stdin after the script is the payload (cwd = the checkout, LC_ALL=C).
# Confinement follows the code-editor plugin's ops.sh. Exit codes: EXIT_REFUSALS in src/store/opsScript.js.
#   presence                    M <in-tree|out-of-tree|absent>: what .atlas is, never resolved (a dangling link reads out-of-tree)
#   read-atlas <max>            R <root> / M <mode> / I <0|1> / [L <d> <w> <main>: only when .atlas is absent and ignored in a linked worktree: <main> is the main checkout,
#                               d 1 when its .atlas is a real directory, w 1 on Windows (Git Bash)] / then per layout file: F <size> <rel>\n<bytes>\n | B <size> <rel> | X <rel>
#   read-files <max> <rel>...   R <root> / then one header per argument, in order: F <size> | M | X | B <size> | N / then the bytes of every F, concatenated in order
#   write <rel>                 stdin = the bytes; atomic; creates .atlas, elements/, views/, transitions/
#   delete <rel>...             missing files are skipped
#   head [<rel>...]             line 1: HEAD sha, then per argument D (uncommitted changes: staged, unstaged or untracked) | C; nothing outside git or without HEAD
#   commits <sha>...            per argument: A (ancestor of HEAD) | U (exists, not an ancestor) | M (malformed or unknown) | N (no git)
#   read-blobs <max> <blob>...  R <root> / then one header per argument, in order: F <size> | B <size> | M (malformed, absent or not a blob) | N (no git) / then per F: <size>\n<bytes>\n
set -u

E_NOTDIR=65 E_OUTSIDE=66 E_REFUSED=67 E_DENIED=68 E_NOTOOL=69

op=${1:-}
[ -n "$op" ] || exit 64
shift

command -v realpath >/dev/null 2>&1 || { printf realpath >&2; exit "$E_NOTOOL"; }
ROOT=$(pwd -P) || exit 64
[ "$ROOT" != / ] || exit "$E_REFUSED"
NL='
'
case $ROOT in *"$NL"*) exit "$E_REFUSED" ;; esac

TMP=
FILE_TMP=
cleanup() {
  [ -z "$TMP" ] || rm -rf -- "$TMP"
  [ -z "$FILE_TMP" ] || rm -f -- "$FILE_TMP"
}
trap cleanup EXIT

# True when a path has a .git component, in any letter case.
has_git() { case /$1/ in */[.][gG][iI][tT]/*) return 0 ;; esac; return 1; }

# True when resolved path $1 is inside the checkout and not in .git.
in_root() {
  case $1 in "$ROOT"/*) ;; *) return 1 ;; esac
  ! has_git "${1#"$ROOT"}"
}

# Sets MODE from what .atlas is, without resolving it: out-of-tree (a link, dangling included), in-tree (anything else that exists), absent.
atlas_kind() {
  if [ -L .atlas ]; then MODE=out-of-tree
  elif [ -e .atlas ]; then MODE=in-tree
  else MODE=absent
  fi
}

# Sets MODE (atlas_kind) and, unless absent, ATLAS (the resolved .atlas directory). Returns 1 when absent.
# An out-of-tree .atlas (a link) may resolve outside the checkout (the main checkout's copy); never to / or into .git.
atlas_dir() {
  atlas_kind
  [ "$MODE" != absent ] || return 1
  ATLAS=$(realpath -e -- .atlas 2>/dev/null) || exit "$E_NOTDIR"
  [ -d "$ATLAS" ] || exit "$E_NOTDIR"
  [ "$ATLAS" != / ] || exit "$E_REFUSED"
  ! has_git "$ATLAS" || exit "$E_REFUSED"
  case $ATLAS in *"$NL"*) exit "$E_REFUSED" ;; esac
  return 0
}

# Prints 1 when git ignores .atlas in this checkout (so a real directory there is shared untracked state), else 0.
# Always 0 for an out-of-tree .atlas, and when git is missing or fails. Probes a path inside .atlas: git reports a path
# inside an excluded directory as ignored through file, directory-only (`.atlas/`) and contents (`.atlas/*`) patterns
# alike, whether or not .atlas exists, so the verdict is the same before and after the first write. The name is outside
# the layout (check_rel), so it is never tracked. Never probe a trailing-slash path (`.atlas/`): git matches the empty
# pattern a blank CRLF line of a .gitignore becomes against its empty last component. Git applies no ignore rule to a
# tracked path, so a .atlas with tracked contents is 0 however a rule matches it; that is checked only after a match.
atlas_ignored() {
  [ "$MODE" != out-of-tree ] || { printf 0; return 0; }
  command -v git >/dev/null 2>&1 || { printf 0; return 0; }
  if git check-ignore -q .atlas/code-atlas-probe 2>/dev/null && ! git ls-files --error-unmatch .atlas >/dev/null 2>&1; then printf 1; else printf 0; fi
}

# Prints the L frame for a worktree whose .atlas is absent and git-ignored: the main checkout and whether its .atlas is a directory
# to link to. Nothing in the main checkout itself, outside git, or when the main checkout's path is not safe to print.
main_frame() {
  command -v git >/dev/null 2>&1 || return 0
  _m=$(git worktree list --porcelain 2>/dev/null | head -n 1) || return 0
  case $_m in "worktree "*) _m=${_m#worktree } ;; *) return 0 ;; esac
  _m=$(cd -- "$_m" 2>/dev/null && pwd -P) || return 0
  case $_m in "$ROOT" | "" | *"$NL"*) return 0 ;; esac
  _d=0
  { [ -d "$_m/.atlas" ] && [ ! -L "$_m/.atlas" ]; } && _d=1
  _w=0
  case $(uname -s 2>/dev/null) in MINGW* | MSYS* | CYGWIN*) _w=1 ;; esac
  printf 'L %s %s %s\n' "$_d" "$_w" "$_m"
  return 0
}

in_atlas() { case $1 in "$ATLAS"/*) return 0 ;; esac; return 1; }

# The layout names (src/store/files.js ATLAS_FILE_RE): exits E_REFUSED for anything else.
check_rel() {
  case $1 in
    atlas.json) return 0 ;;
    elements/*.json) _b=${1#elements/}; _b=${_b%.json} ;;
    views/*.json) _b=${1#views/}; _b=${_b%.json} ;;
    views/*.mmd) _b=${1#views/}; _b=${_b%.mmd} ;;
    views/*.html) _b=${1#views/}; _b=${_b%.html} ;;
    transitions/*.json) _b=${1#transitions/}; _b=${_b%.json} ;;
    *) exit "$E_REFUSED" ;;
  esac
  safe_base "$_b" || exit "$E_REFUSED"
}

# True when $1 is a full git object id: 40 or 64 lowercase hex characters.
is_object_id() {
  case $1 in *[!0-9a-f]*) return 1 ;; esac
  [ "${#1}" -eq 40 ] || [ "${#1}" -eq 64 ]
}

safe_base() {
  case $1 in
    [a-z]*) case $1 in *[!a-z0-9-]*) return 1 ;; esac; return 0 ;;
  esac
  return 1
}

# Copies resolved file $1 to $TMP/f (so the size and the bytes are one snapshot) and frames it: header prefix $2.
frame() {
  cat -- "$1" > "$TMP/f" 2>/dev/null || return 1
  size=$(wc -c < "$TMP/f") || return 1
  size=$((size + 0))
  if [ "$size" -gt "$max" ]; then
    printf 'B %s%s\n' "$size" "$2"
  else
    printf 'F %s%s\n' "$size" "$2"
    cat -- "$TMP/f"
    printf '\n'
  fi
}

emit_atlas_file() {
  _f=$ATLAS/$1
  [ -e "$_f" ] || [ -L "$_f" ] || return 0
  _r=$(realpath -e -- "$_f" 2>/dev/null) || { printf 'X %s\n' "$1"; return 0; }
  in_atlas "$_r" || { printf 'X %s\n' "$1"; return 0; }
  [ -f "$_r" ] || return 0
  frame "$_r" " $1" || printf 'X %s\n' "$1"
}

# The per-file read of the layout files: one realpath, cat and wc per file, every confinement verdict. The fallback for read_atlas_batch.
read_atlas_per_file() {
  emit_atlas_file atlas.json
  for _f in "$ATLAS"/elements/*.json; do
    _n=${_f##*/}
    if safe_base "${_n%.json}"; then emit_atlas_file "elements/$_n"; fi
  done
  for _f in "$ATLAS"/views/*.json "$ATLAS"/views/*.mmd "$ATLAS"/views/*.html; do
    _n=${_f##*/}
    if safe_base "${_n%.*}"; then emit_atlas_file "views/$_n"; fi
  done
  for _f in "$ATLAS"/transitions/*.json; do
    _n=${_f##*/}
    if safe_base "${_n%.json}"; then emit_atlas_file "transitions/$_n"; fi
  done
  return 0
}

# The same frames as read_atlas_per_file with a process count that does not grow with the file count. Writes nothing to stdout until its
# single final cat; returns 1 (nothing written) to request the per-file read. A regular file (neither it nor its directory is a link) is its
# own realpath inside $ATLAS: it is copied (one snapshot for its size and bytes) and sized in bulk. Any other entry goes through
# emit_atlas_file at its own position, into a part file. No $(...), pipe or subshell in a per-entry loop: forks are what this avoids.
# Layout names are [a-z0-9-] plus the extension (safe_base), so they are safe to word-split; $ATLAS and $TMP are always quoted.
read_atlas_batch() {
  _cands=
  if [ -e "$ATLAS/atlas.json" ] || [ -L "$ATLAS/atlas.json" ]; then _cands=atlas.json; fi
  for _f in "$ATLAS"/elements/*.json; do
    _n=${_f##*/}
    if safe_base "${_n%.json}" && { [ -e "$_f" ] || [ -L "$_f" ]; }; then _cands="$_cands elements/$_n"; fi
  done
  for _f in "$ATLAS"/views/*.json "$ATLAS"/views/*.mmd "$ATLAS"/views/*.html; do
    _n=${_f##*/}
    if safe_base "${_n%.*}" && { [ -e "$_f" ] || [ -L "$_f" ]; }; then _cands="$_cands views/$_n"; fi
  done
  for _f in "$ATLAS"/transitions/*.json; do
    _n=${_f##*/}
    if safe_base "${_n%.json}" && { [ -e "$_f" ] || [ -L "$_f" ]; }; then _cands="$_cands transitions/$_n"; fi
  done
  [ -n "$_cands" ] || return 0

  mkdir -- "$TMP/c" "$TMP/c/elements" "$TMP/c/views" "$TMP/c/transitions" 2>/dev/null || return 1
  _irr=' ' _i=0 _top= _els= _vws= _trs=
  for _rel in $_cands; do
    _i=$((_i + 1))
    _reg=0
    case $_rel in
      */*) _d=${_rel%%/*}
           if [ ! -L "$ATLAS/$_d" ] && [ ! -L "$ATLAS/$_rel" ] && [ -f "$ATLAS/$_rel" ]; then _reg=1; fi ;;
      *) if [ ! -L "$ATLAS/$_rel" ] && [ -f "$ATLAS/$_rel" ]; then _reg=1; fi ;;
    esac
    if [ "$_reg" -eq 1 ]; then
      case $_rel in
        elements/*) _els="$_els $_rel" ;;
        views/*) _vws="$_vws $_rel" ;;
        transitions/*) _trs="$_trs $_rel" ;;
        *) _top="$_top $_rel" ;;
      esac
    else
      _irr="$_irr$_i "
      { emit_atlas_file "$_rel"; } > "$TMP/h$_i"
    fi
  done

  for _g in "$_top:" "$_els:elements/" "$_vws:views/" "$_trs:transitions/"; do
    set --
    for _rel in ${_g%%:*}; do set -- "$@" "$ATLAS/$_rel"; done
    if [ $# -gt 0 ]; then cp -- "$@" "$TMP/c/${_g#*:}" 2>/dev/null || return 1; fi
  done

  set --
  _i=0
  for _rel in $_cands; do
    _i=$((_i + 1))
    case $_irr in *" $_i "*) continue ;; esac
    set -- "$@" "$TMP/c/$_rel"
  done
  : > "$TMP/sizes"
  if [ $# -gt 0 ]; then wc -c -- "$@" > "$TMP/sizes" 2>/dev/null || return 1; fi

  printf '\n' > "$TMP/n"
  # The sizes are read through a redirect on the group: a failed open skips the group (and returns 1 below) instead of exiting the shell, as
  # a failed `exec` redirect would. The group is not a subshell, so the positional parameters it builds persist.
  _ok=0
  {
    set --
    _i=0
    for _rel in $_cands; do
      _i=$((_i + 1))
      case $_irr in *" $_i "*) set -- "$@" "$TMP/h$_i"; continue ;; esac
      read -r _s _rest <&3 || return 1
      case $_s in '' | *[!0-9]*) return 1 ;; esac
      _s=$((_s + 0))
      if [ "$_s" -gt "$max" ]; then
        printf 'B %s %s\n' "$_s" "$_rel" > "$TMP/h$_i"
        set -- "$@" "$TMP/h$_i"
      else
        printf 'F %s %s\n' "$_s" "$_rel" > "$TMP/h$_i"
        set -- "$@" "$TMP/h$_i" "$TMP/c/$_rel" "$TMP/n"
      fi
    done
    _ok=1
  } 3< "$TMP/sizes" 2>/dev/null
  [ "$_ok" -eq 1 ] || return 1
  [ $# -gt 0 ] || return 0
  cat -- "$@"
  _rc=$?
  # 126/127: cat never started (e.g. argv too long), nothing was written. Any other failure may have written part of the reply.
  case $_rc in 0) return 0 ;; 126 | 127) return 1 ;; esac
  exit 64
}

# read-files, per entry (the fallback for read_files_batch): the verdicts and frames of one realpath, cat and wc per file.
# Headers are collected, each F file is copied to $TMP/c<n> (one snapshot for its size and bytes), then the reply is written.
read_files_per_file() {
  _n0=$#
  _h= _n=0
  for _p; do
    _p=./$_p
    if [ ! -e "$_p" ]; then _h="${_h}M$NL"; continue; fi
    _r=$(realpath -e -- "$_p" 2>/dev/null) || { _h="${_h}M$NL"; continue; }
    in_root "$_r" || { _h="${_h}X$NL"; continue; }
    [ -f "$_r" ] && [ -r "$_r" ] || { _h="${_h}N$NL"; continue; }
    _n=$((_n + 1))
    if ! cat -- "$_r" > "$TMP/c$_n" 2>/dev/null; then _h="${_h}N$NL"; continue; fi
    _s=$(wc -c < "$TMP/c$_n") || { _h="${_h}N$NL"; continue; }
    _s=$((_s + 0))
    if [ "$_s" -gt "$max" ]; then _h="${_h}B $_s$NL"; else _h="${_h}F $_s$NL"; set -- "$@" "$TMP/c$_n"; fi
  done
  shift "$_n0"
  printf 'R %s\n%s' "$ROOT" "$_h"
  [ $# -eq 0 ] || cat -- "$@" || exit 64
  return 0
}

# The same reply as read_files_per_file with a process count that does not grow with the path count: one realpath, wc, cat, then wc again
# to prove the bytes read are the bytes sized. Writes nothing to stdout until its final cat; returns 1 (nothing written) to request the
# per-entry read: a failed tool, an unparsable or disagreeing size, or a resolved path holding a newline (its realpath line count is off).
# Stage verdicts are kept as newline-terminated lists in variables and popped in argument order. No $(...), pipe or subshell in a loop.
read_files_batch() {
  _n0=$#
  _v1=
  for _p; do
    if [ -e "./$_p" ]; then _v1="${_v1}S$NL"; set -- "$@" "./$_p"; else _v1="${_v1}M$NL"; fi
  done
  shift "$_n0"

  _ns=$# _v2=
  if [ "$_ns" -gt 0 ]; then
    realpath -e -- "$@" > "$TMP/r" 2>/dev/null || return 1
    set --
    _got=0
    while IFS= read -r _r; do
      _got=$((_got + 1))
      if ! in_root "$_r"; then _v2="${_v2}X$NL"
      elif [ -f "$_r" ] && [ -r "$_r" ]; then _v2="${_v2}C$NL"; set -- "$@" "$_r"
      else _v2="${_v2}N$NL"
      fi
    done < "$TMP/r"
    [ "$_got" -eq "$_ns" ] || return 1
  fi

  _nc=$# _v3= _v4=
  if [ "$_nc" -gt 0 ]; then
    wc -c -- "$@" > "$TMP/s1" 2>/dev/null || return 1
    _got=0
    while read -r _s _rest; do
      [ "$_got" -lt "$_nc" ] || break
      _got=$((_got + 1))
      case $_s in '' | *[!0-9]*) return 1 ;; esac
      _s=$((_s + 0))
      _c=$1
      shift
      if [ "$_s" -gt "$max" ]; then _v3="${_v3}B $_s$NL"
      else _v3="${_v3}F $_s$NL"; _v4="${_v4}$_s$NL"; set -- "$@" "$_c"
      fi
    done < "$TMP/s1"
    [ "$_got" -eq "$_nc" ] || return 1
  fi

  _nf=$#
  if [ "$_nf" -gt 0 ]; then
    cat -- "$@" > "$TMP/all" 2>/dev/null || return 1
    wc -c -- "$@" "$TMP/all" > "$TMP/s2" 2>/dev/null || return 1
    _got=0 _sum=0
    while read -r _s _rest; do
      _got=$((_got + 1))
      case $_s in '' | *[!0-9]*) return 1 ;; esac
      _s=$((_s + 0))
      if [ "$_got" -le "$_nf" ]; then
        _e=${_v4%%"$NL"*}
        _v4=${_v4#*"$NL"}
        [ "$_s" -eq "$_e" ] || return 1
        _sum=$((_sum + _s))
      elif [ "$_got" -eq $((_nf + 1)) ]; then
        [ "$_s" -eq "$_sum" ] || return 1
      else
        break
      fi
    done < "$TMP/s2"
    [ "$_got" -gt "$_nf" ] || return 1
  fi

  _h=
  while [ -n "$_v1" ]; do
    _t=${_v1%%"$NL"*}
    _v1=${_v1#*"$NL"}
    if [ "$_t" = S ]; then
      _t=${_v2%%"$NL"*}
      _v2=${_v2#*"$NL"}
      if [ "$_t" = C ]; then _t=${_v3%%"$NL"*}; _v3=${_v3#*"$NL"}; fi
    fi
    _h="${_h}${_t}$NL"
  done
  printf 'R %s\n%s' "$ROOT" "$_h"
  [ "$_nf" -eq 0 ] || cat -- "$TMP/all" || exit 64
  return 0
}

case $op in
  presence)
    atlas_kind
    printf 'M %s\n' "$MODE"
    exit 0
    ;;

  read-atlas)
    [ $# -ge 1 ] || exit 64
    max=$1
    printf 'R %s\n' "$ROOT"
    if atlas_dir; then present=1; else present=0; fi
    _i=$(atlas_ignored)
    printf 'M %s\nI %s\n' "$MODE" "$_i"
    if [ "$present" -eq 0 ]; then
      if [ "$_i" = 1 ]; then main_frame; fi
      exit 0
    fi
    TMP=$(mktemp -d) || exit 64
    read_atlas_batch || read_atlas_per_file
    ;;

  read-files)
    [ $# -ge 1 ] || exit 64
    max=$1
    shift
    TMP=$(mktemp -d) || exit 64
    read_files_batch "$@" || read_files_per_file "$@"
    ;;

  write)
    [ $# -ge 1 ] || exit 64
    command -v mktemp >/dev/null 2>&1 || { printf mktemp >&2; exit "$E_NOTOOL"; }
    rel=$1
    check_rel "$rel"
    if ! atlas_dir; then
      mkdir .atlas 2>/dev/null || exit "$E_DENIED"
      atlas_dir || exit 64
    fi
    case $rel in
      */*)
        _d=${rel%/*}
        [ -e "$ATLAS/$_d" ] || [ -L "$ATLAS/$_d" ] || mkdir -- "$ATLAS/$_d" 2>/dev/null || exit "$E_DENIED"
        _rd=$(realpath -e -- "$ATLAS/$_d" 2>/dev/null) || exit "$E_NOTDIR"
        # A symlinked elements/, views/ or transitions/ is refused, wherever it points.
        [ "$_rd" = "$ATLAS/$_d" ] || exit "$E_OUTSIDE"
        [ -d "$_rd" ] || exit "$E_NOTDIR"
        ;;
      *) _rd=$ATLAS ;;
    esac
    dest=$_rd/${rel##*/}
    [ ! -L "$dest" ] || exit "$E_OUTSIDE"
    [ ! -e "$dest" ] || [ -f "$dest" ] || exit "$E_REFUSED"
    FILE_TMP=$(mktemp "$_rd/.code-atlas-XXXXXX") || exit "$E_DENIED"
    cat > "$FILE_TMP" || exit 64
    chmod "$(printf '%03o' $((0666 & ~$(umask))))" -- "$FILE_TMP" || exit 64
    mv -f -- "$FILE_TMP" "$dest" || exit "$E_DENIED"
    FILE_TMP=
    ;;

  delete)
    for rel; do check_rel "$rel"; done
    atlas_dir || exit 0
    for rel; do
      case $rel in
        */*) _rd=$(realpath -e -- "$ATLAS/${rel%/*}" 2>/dev/null) || continue
             [ "$_rd" = "$ATLAS/${rel%/*}" ] || exit "$E_OUTSIDE" ;;
        *) _rd=$ATLAS ;;
      esac
      _f=$_rd/${rel##*/}
      if [ -L "$_f" ] || [ -f "$_f" ]; then rm -f -- "$_f" || exit "$E_DENIED"; fi
    done
    ;;

  head)
    command -v git >/dev/null 2>&1 || exit 0
    _h=$(git rev-parse --verify -q HEAD 2>/dev/null) || exit 0
    printf '%s\n' "$_h"
    GIT_LITERAL_PATHSPECS=1
    export GIT_LITERAL_PATHSPECS
    for _p; do
      if [ -n "$(git status --porcelain --untracked-files=all -- "$_p" 2>/dev/null)" ]; then printf 'D\n'; else printf 'C\n'; fi
    done
    ;;

  commits)
    if ! command -v git >/dev/null 2>&1; then for _s; do printf 'N\n'; done; exit 0; fi
    for _s; do
      if ! is_object_id "$_s" || ! git cat-file -e "$_s^{commit}" 2>/dev/null; then printf 'M\n'
      elif git merge-base --is-ancestor "$_s" HEAD 2>/dev/null; then printf 'A\n'
      else printf 'U\n'
      fi
    done
    ;;

  read-blobs)
    [ $# -ge 1 ] || exit 64
    max=$1
    shift
    if ! command -v git >/dev/null 2>&1; then
      printf 'R %s\n' "$ROOT"
      for _b; do printf 'N\n'; done
      exit 0
    fi
    TMP=$(mktemp -d) || exit 64
    # Two git processes however many ids: one batch-check for the verdicts, one batch read of the blobs that fit. Lists are popped in argument order.
    _v1= _ids= _nv=0
    for _b; do
      if is_object_id "$_b"; then _v1="${_v1}S$NL"; _ids="${_ids}$_b$NL"; _nv=$((_nv + 1)); else _v1="${_v1}M$NL"; fi
    done
    _v2= _want=
    if [ "$_nv" -gt 0 ]; then
      printf '%s' "$_ids" > "$TMP/ids"
      # Fails (no output) outside a repository: nothing resolves there, as `cat-file -t` per id failed.
      if git cat-file --batch-check='%(objecttype) %(objectsize)' < "$TMP/ids" > "$TMP/chk" 2>/dev/null; then
        _got=0
        while read -r _t _s; do
          _got=$((_got + 1))
          _id=${_ids%%"$NL"*}
          _ids=${_ids#*"$NL"}
          case $_s in '' | *[!0-9]*) _t= ;; esac
          if [ "$_t" != blob ]; then _v2="${_v2}M$NL"
          elif [ "$((_s + 0))" -gt "$max" ]; then _v2="${_v2}B $((_s + 0))$NL"
          else _v2="${_v2}F $((_s + 0))$NL"; _want="${_want}$_id$NL"
          fi
        done < "$TMP/chk"
        [ "$_got" -eq "$_nv" ] || exit 64
      else
        _i=0
        while [ "$_i" -lt "$_nv" ]; do _v2="${_v2}M$NL"; _i=$((_i + 1)); done
      fi
    fi
    _h=
    while [ -n "$_v1" ]; do
      _t=${_v1%%"$NL"*}
      _v1=${_v1#*"$NL"}
      if [ "$_t" = S ]; then _t=${_v2%%"$NL"*}; _v2=${_v2#*"$NL"}; fi
      _h="${_h}${_t}$NL"
    done
    printf 'R %s\n%s' "$ROOT" "$_h"
    if [ -n "$_want" ]; then
      printf '%s' "$_want" > "$TMP/want"
      # Blobs are immutable, so they stream straight from git: `<size>\n<bytes>\n` per blob.
      git cat-file --batch='%(objectsize)' < "$TMP/want" 2>/dev/null || exit 64
    fi
    ;;

  *) exit 64 ;;
esac
exit 0
