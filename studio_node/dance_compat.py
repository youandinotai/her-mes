"""Upstream-compatible DANCE inference adapters with bounded DINO batches."""
from __future__ import annotations

import inspect
from types import SimpleNamespace


class SingleBatchDinoPipe:
    """Run DINO preprocessing and encoding one image at a time."""

    def __init__(self, pipe, device="cpu", dtype=None, torch_module=None):
        if torch_module is None:
            import torch as torch_module
        self._pipe = pipe
        self._torch = torch_module
        self.device = device
        self.dtype = dtype

    def __getattr__(self, name):
        return getattr(self._pipe, name)

    def feature_extractor_dinov2(self, images, **kwargs):
        batch = list(images) if isinstance(images, (list, tuple)) else [images]
        if not batch:
            raise ValueError("DINO preprocessing requires at least one image")
        processed = [
            self._pipe.feature_extractor_dinov2([image], **kwargs).pixel_values
            for image in batch
        ]
        return SimpleNamespace(pixel_values=self._torch.cat(processed, dim=0))

    def image_encoder_dinov2(self, pixel_values):
        count = int(pixel_values.shape[0])
        if count < 1:
            raise ValueError("DINO encoding requires at least one image")
        encoded = [
            self._pipe.image_encoder_dinov2(pixel_values[index:index + 1]).last_hidden_state
            for index in range(count)
        ]
        return SimpleNamespace(last_hidden_state=self._torch.cat(encoded, dim=0))


def inference_with_precomputed(runtime, *, image_folder, image_embed_np, **kwargs):
    """Support both patched inference and clean upstream without recomputing features."""
    try:
        supports_embedding = "image_embed_np" in inspect.signature(runtime.inference).parameters
    except (TypeError, ValueError):
        supports_embedding = False
    if supports_embedding:
        return runtime.inference(
            image_folder=image_folder, image_embed_np=image_embed_np, **kwargs
        )

    original = runtime.extract_and_compare_image_features_with_rmbg
    runtime.extract_and_compare_image_features_with_rmbg = lambda **_ignored: image_embed_np
    try:
        return runtime.inference(image_folder=image_folder, **kwargs)
    finally:
        runtime.extract_and_compare_image_features_with_rmbg = original
