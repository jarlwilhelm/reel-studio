# Splitter model

`htdemucs_6s_seg39.onnx.part0..2` joined together = one ONNX file (see `bytes` in `model.js`).

- Model: HT-Demucs 6-stem (`htdemucs_6s`) by Alexandre Défossez / Meta AI, MIT license.
  Weights: https://huggingface.co/adefossez/HTDemucs-6s (`5c90dfd2.safetensors`).
- Exported to ONNX with the patches from `demucs-onnx` (MIT, https://github.com/StemSplit/demucs-onnx),
  with `segment = 3.9` s — the same setting as Demucs' own `--segment` option — so each chunk needs about
  half the memory of the default 7.8 s. On a test mix, quality matched the 7.8 s model (drums 14.5 dB, bass 10.8 dB SDR).
- Made browser-friendly: constants folded with onnxruntime, attention computed in slices of 336 queries
  (same math, less memory), weights stored as fp16 and converted right before use.
- Split into <100 MB pieces because GitHub rejects larger files.

Input `mix` float32 [1, 2, 171990] (44.1 kHz stereo). Output `stems` float32 [1, 6, 2, 171990]:
drums, bass, other, vocals, guitar, piano.
