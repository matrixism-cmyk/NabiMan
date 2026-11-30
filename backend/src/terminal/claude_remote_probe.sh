# NabiMan: what Claude Code is running here, for the session tiles.
# Runs over the tile's own SSH connection (ControlMaster), as the login user.
# Prints, one per line (tab-separated):
#   C <pid of this SSH connection's sshd>
#   R <1 if under that connection else 0> <base64 of the session record>
#   O <session id> <transcript size>
#   M <session id> <from> <timestamp> <msg_id> <base64 first line>   (peer messages after the given offset)
#   V <session id> <model>   the model that last answered in that session
#   A <kind>         an AI agent running under this connection (claude, codex, gemini, aider, opencode)
#   U <pid> <user>   a Claude under this connection whose record is not ours to read (after `su -`, say)
# Only addresses, times, ids and each message's first line leave the machine.
# Offsets come in as lines "<session id> <offset>" in NABIMAN_OFFSETS.
export LC_ALL=C
parent() { awk '{ sub(/^.*\) /, ""); print $2 }' "/proc/$1/stat" 2>/dev/null; }
starttime() { awk '{ sub(/^.*\) /, ""); print $20 }' "/proc/$1/stat" 2>/dev/null; }
is_sshd() { case "$(cat "/proc/$1/comm" 2>/dev/null)" in sshd*) return 0;; esac; return 1; }
# The sshd for this connection: the one just below the topmost sshd (the listener).
conn=""; below=""; p=$$
while [ -n "$p" ] && [ "$p" -gt 1 ]; do
  if is_sshd "$p"; then conn=$below; below=$p; fi
  p=$(parent "$p")
done
[ -n "$conn" ] || conn=$below
printf 'C\t%s\n' "$conn"
under() { q=$1; n=0; while [ -n "$q" ] && [ "$q" -gt 1 ] && [ $n -lt 64 ]; do [ "$q" = "$conn" ] && return 0; q=$(parent "$q"); n=$((n+1)); done; return 1; }
field() { printf '%s' "$1" | grep -o "\"$2\":\"[^\"]*\"" | head -n 1 | cut -d'"' -f4; }
num() { printf '%s' "$1" | grep -o "\"$2\":[0-9]*" | head -n 1 | cut -d: -f2; }
seen=" "
# One session record, and what its transcript holds: `record <file> <home>`.
record() {
  f=$1; home=$2
  [ -f "$f" ] || return 0
  rec=$(head -c 65536 "$f" | tr -d '\n')
  pid=$(num "$rec" pid)
  [ -n "$pid" ] && [ -d "/proc/$pid" ] || return 0
  seen="$seen$pid "
  [ "$(starttime "$pid")" = "$(field "$rec" procStart)" ] || return 0
  in=0; under "$pid" && in=1
  printf 'R\t%s\t%s\n' "$in" "$(printf '%s' "$rec" | base64 | tr -d '\n')"
  sid=$(field "$rec" sessionId)
  case "$sid" in *[!0-9a-f-]*|"") return 0;; esac
  t=$(ls "$home"/.claude/projects/*/"$sid".jsonl 2>/dev/null | head -n 1)
  [ -n "$t" ] || return 0
  size=$(wc -c < "$t" | tr -d ' ')
  off=$(printf '%s\n' "$NABIMAN_OFFSETS" | awk -v s="$sid" '$1 == s { print $2 }' | head -n 1)
  case "$off" in ''|*[!0-9]*) off=0;; esac
  [ "$off" -gt "$size" ] && off=0
  if [ "$size" -gt "$off" ]; then
    tail -c +"$((off + 1))" "$t" | head -c "$((size - off))" | grep -a '"kind":"peer"' | while IFS= read -r line; do
      from=$(field "$line" from); at=$(field "$line" timestamp); id=$(field "$line" msg_id)
      # The first line it said (up to the first escape), for the arrow's tooltip.
      said=$(printf '%s' "$line" | sed -n 's/.*<cross-session-message[^>]*>\\n\([^\\]*\).*/\1/p' | head -c 400 | base64 | tr -d '\n')
      [ -n "$from" ] && [ -n "$at" ] && printf 'M\t%s\t%s\t%s\t%s\t%s\n' "$sid" "$from" "$at" "$id" "$said"
    done
  fi
  printf 'O\t%s\t%s\n' "$sid" "$size"
  model=$(tail -c 400000 "$t" 2>/dev/null | grep -ao '"model":"claude-[A-Za-z0-9._-]*"' | tail -n 1 | cut -d'"' -f4)
  [ -n "$model" ] && printf 'V\t%s\t%s\n' "$sid" "$model"
}
for f in "$HOME"/.claude/sessions/*.json; do record "$f" "$HOME"; done
# Claude Code under this connection that is someone else's (a `su -` to root,
# say): when its record cannot be read, that it runs there can still be shown.
is_claude() {
  a0=$(tr '\0' '\n' < "/proc/$1/cmdline" 2>/dev/null | head -n 2 | tr '\n' ' ')
  case "$a0" in *bg-pty-host*|*" daemon "*) return 1;; esac
  case "${a0%% *}" in claude|claude.exe|*/claude|*/claude.exe) return 0;; esac
  case "${a0%% *}" in */claude/versions/[0-9]*) return 0;; esac
  case "$a0" in node\ */claude-code/*|*/node\ */claude-code/*) return 0;; esac
  return 1
}
for d in /proc/[0-9]*; do
  pid=${d#/proc/}
  case "$seen" in *" $pid "*) continue;; esac
  is_claude "$pid" || continue
  is_claude "$(parent "$pid")" && continue
  under "$pid" || continue
  user=$(stat -c %U "$d" 2>/dev/null)
  case "$user" in ''|*[!A-Za-z0-9._-]*) continue;; esac
  # Logged in as root and switched to that user (`su master`): root may read
  # the record, so the tile shows the session's name and address as usual.
  uhome=$(getent passwd "$user" 2>/dev/null | cut -d: -f6)
  if [ -n "$uhome" ] && [ -r "$uhome/.claude/sessions/$pid.json" ]; then
    record "$uhome/.claude/sessions/$pid.json" "$uhome"
    continue
  fi
  printf 'U\t%s\t%s\n' "$pid" "$user"
done
# Which AI agents run under this connection, whoever owns them: by program name.
kind_of() {
  a0=$(tr '\0' '\n' < "/proc/$1/cmdline" 2>/dev/null | head -n 3 | tr '\n' ' ')
  case "$a0" in *bg-pty-host*|*" daemon "*|*" attach "*) return 1;; esac
  n=${a0%% *}; n=${n##*/}; n=${n%.exe}
  case "${a0%% *}" in */claude/versions/[0-9]*) echo claude; return 0;; esac
  case "$n" in claude|codex|gemini|aider|opencode) echo "$n"; return 0;; esac
  case "$a0" in */claude-code/*) echo claude;; */@openai/codex/*) echo codex;; */gemini-cli/*) echo gemini;; */bin/aider*) echo aider;; *) return 1;; esac
}
for d in /proc/[0-9]*; do
  pid=${d#/proc/}
  k=$(kind_of "$pid") || continue
  under "$pid" || continue
  printf 'A\t%s\n' "$k"
done | sort -u
