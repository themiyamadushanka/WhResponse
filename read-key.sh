# Input stays hidden. Report only the number of non-whitespace characters.
read_key() {
  local value
  while true; do
    IFS= read -rs -p "$2 key (paste once, then press Enter): " value || return 1
    printf '\n'
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ -z $value ]]; then
      echo 'Nothing received. Try right-click to paste.'
    elif [[ $value == *[[:space:]]* ]]; then
      echo 'Unexpected spaces. Copy just the key and try again.'
    else
      printf '%s key received (%d characters).\n' "$2" "${#value}"
      printf -v "$1" '%s' "$value"
      return 0
    fi
  done
}
