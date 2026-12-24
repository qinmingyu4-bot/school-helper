#!/usr/bin/env bash
# One-time local setup, outside the repository. Inference does not require network access.
set -euo pipefail
if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
  echo "This preview requires Apple silicon and Python 3.12." >&2
  exit 1
fi
cache="$HOME/Library/Caches/StudyBridge/classroom"
mkdir -p "$cache/whisper" "$cache/qwen"
cd "$cache"
if [[ ! -x venv/bin/python ]]; then
  "${PYTHON:-python3.12}" -m venv venv
fi
venv/bin/python -m pip install --disable-pip-version-check mlx-whisper==0.4.3 mlx-lm==0.32.2 opencc-python-reimplemented==0.1.7
venv/bin/python -m pip check

download() {
  local path=$1 repo=$2 rev=$3 sha=${4:-}
  if [[ ! -s "$path" ]]; then
    curl -fLsS --retry 3 --connect-timeout 20 --speed-limit 256 --speed-time 60 \
      "https://huggingface.co/$repo/resolve/$rev/${path#*/}" -o "$path.part"
    mv "$path.part" "$path"
  fi
  if [[ -n "$sha" ]]; then
    echo "$sha  $path" | shasum -a 256 -c -
  fi
}
asr=45f3915923c7a79a5a5b5a7d909d39aeb0e5630e
lm=8b403126fc14f14cfc99bb4cfa72ecbc129ea677
download whisper/config.json mlx-community/whisper-small-mlx "$asr"
download whisper/weights.npz mlx-community/whisper-small-mlx "$asr" 55b6674c9b339702d486e2b1573839a66f8ec8f821ed2886993ef717a86b09f5
for file in config.json model.safetensors.index.json tokenizer_config.json tokenizer.json special_tokens_map.json; do
  download "qwen/$file" mlx-community/Qwen2.5-1.5B-Instruct-4bit "$lm"
done
download qwen/model.safetensors mlx-community/Qwen2.5-1.5B-Instruct-4bit "$lm" 0979f33d1bc58afcf696d13f57977644e7b11a6f0eec3e631d8e9463d18c0717
