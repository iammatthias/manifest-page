#!/bin/sh
# Side-by-side strips of the study's shots, one per screen, scheme and width: Now, A, B, C, D.
# Run after shots.ts: sh factory/experiments/language-5/montage.sh
cd "$(dirname "$0")" || exit 1
mkdir -p montages
for screen in docs writing settings publish studio-home read-issue; do
  for scheme in light dark; do
    bg=$([ "$scheme" = light ] && echo '#c9c9c6' || echo '#3a3a3a')
    montage shots/$screen-now-$scheme-390.png shots/$screen-a-$scheme-390.png shots/$screen-b-$scheme-390.png shots/$screen-c-$scheme-390.png shots/$screen-d-$scheme-390.png shots/$screen-e-$scheme-390.png -tile 6x1 -geometry 390x844+6+6 -background "$bg" -depth 8 montages/$screen-$scheme-390.png
    montage shots/$screen-now-$scheme-1280.png shots/$screen-a-$scheme-1280.png shots/$screen-b-$scheme-1280.png shots/$screen-c-$scheme-1280.png shots/$screen-d-$scheme-1280.png shots/$screen-e-$scheme-1280.png -tile 6x1 -geometry 1280x900+6+6 -background "$bg" -depth 8 montages/$screen-$scheme-1280.png
  done
done
for scheme in light dark; do
  montage shots/states-now-$scheme.png shots/states-a-$scheme.png shots/states-b-$scheme.png shots/states-c-$scheme.png shots/states-d-$scheme.png shots/states-e-$scheme.png -tile 1x6 -geometry +0+4 -background '#808080' -depth 8 montages/states-$scheme.png
done
