#!/usr/bin/env bash
# Installs the tools this app renders with. Everything lands in $HOME, nothing
# needs root, and every step is skipped if the tool is already there.
#   - ffmpeg / ffprobe: static build (https://johnvansickle.com/ffmpeg/)
#   - piper + en_US-amy-medium voice: offline neural text-to-speech
#   - Roboto Bold: caption font for burned-in subtitles
set -euo pipefail

BIN="$HOME/.local/bin"
FONTS="$HOME/.local/share/fonts"
mkdir -p "$BIN" "$HOME/.cache/dl" "$HOME/.local/share/piper" "$FONTS"

# --- ffmpeg ---------------------------------------------------------------
if [ ! -x "$BIN/ffmpeg" ]; then
  echo "==> installing ffmpeg"
  cd "$HOME/.cache/dl"
  curl -fsSL -o ffmpeg.tar.xz "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
  tar xf ffmpeg.tar.xz
  cp ffmpeg-*-amd64-static/ffmpeg ffmpeg-*-amd64-static/ffprobe "$BIN/"
  chmod +x "$BIN/ffmpeg" "$BIN/ffprobe"
fi
echo "==> ffmpeg: $("$BIN/ffmpeg" -version | head -1)"

# --- piper ----------------------------------------------------------------
if ! python3 -c "import piper" >/dev/null 2>&1; then
  echo "==> installing piper-tts"
  python3 -m pip install --user --break-system-packages piper-tts
fi

# Every voice offered in Settings. Each is ~60 MB and free to use.
VOICES="en_US-amy-medium en_US-ryan-medium en_GB-alba-medium"
for VOICE in $VOICES; do
  # en_US-amy-medium -> lang=en_US, name=amy, quality=medium
  IFS='-' read -r LANG NAME QUALITY <<< "$VOICE"
  MODEL="$HOME/.local/share/piper/$VOICE.onnx"
  [ -f "$MODEL" ] && continue
  echo "==> downloading voice $VOICE"
  BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/$LANG/$NAME/$QUALITY/$VOICE.onnx"
  curl -fsSL -o "$MODEL" "$BASE"
  curl -fsSL -o "$MODEL.json" "$BASE.json"
done
echo "==> piper: $(ls "$HOME/.local/share/piper"/*.onnx 2>/dev/null | wc -l) voice(s) installed"

# --- caption font ---------------------------------------------------------
FONT="$FONTS/Roboto-Bold.ttf"
if [ ! -f "$FONT" ] || [ "$(stat -c%s "$FONT")" -lt 100000 ]; then
  echo "==> downloading caption font"
  curl -fsSL -o "$FONT" \
    "https://github.com/googlefonts/roboto/raw/main/src/hinted/Roboto-Bold.ttf"
fi
echo "==> font: $(stat -c%s "$FONT") bytes"

echo "==> done"
