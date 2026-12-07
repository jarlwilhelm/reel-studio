# Splitter model

`htdemucs_6s_web.onnx.part0..2` joined together = one ONNX file (142.8 MB).

- Source: HT-Demucs 6-stem (`htdemucs_6s`) by Meta / facebookresearch, MIT license.
- ONNX export by StemSplit: https://huggingface.co/Acapellas/htdemucs-6s-onnx (MIT), file `htdemucs_6s_fp16weights.onnx`.
- Changes for the browser: constant-folded with onnxruntime (removes a double-precision ConstantOfShape that onnxruntime-web
  can't run), weights stored as fp16 with Cast nodes. Max output difference vs the original: 4.7e-5.
- Split into <100 MB pieces because GitHub rejects larger files.

Input `mix` float32 [1, 2, 343980] (44.1 kHz stereo, 7.8 s). Output `stems` float32 [1, 6, 2, 343980]:
drums, bass, other, vocals, guitar, piano.
