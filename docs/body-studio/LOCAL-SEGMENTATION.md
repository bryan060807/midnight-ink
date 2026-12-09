# Optional local u2netp segmentation companion

Status: implemented companion and offline contracts; actual model inference, hardware performance, full HTTP integration and tattoo-mask quality are **NOT VERIFIED**. No model or package was installed/downloaded and the companion was not started during implementation. Python AST parsing passed. Module discovery found numpy, Pillow and onnxruntime in the current Python environment, which does not establish usable versions or hardware acceptance.

The Windows runtime can optionally invoke `scripts/body-studio/local-segmentation.py` over fixed loopback `127.0.0.1:8199`. This is a Windows operator companion, not a Fedora infrastructure service. Do not expose it through nginx, tunnels, Cloudflare, LAN binding or public worker endpoints. There is no automatic startup, installation, model fetch or PM2 registration.

## Dependencies and artifact approval

Required optional Python packages: `numpy`, `Pillow`, `onnxruntime` (CPU). Python 3.10+ is required. This task does not establish an approved version lock. The operator must choose a compatible maintained environment, record exact versions in the acceptance receipt, and approve any package installation separately. rembg itself is not required: direct ONNX loading deliberately avoids its automatic model-download path.

The supported model contract is the small U-2-Net `u2netp.onnx`, with float input `[1,3,320,320]` and first output `[1,1,320,320]`. Larger U-2-Net and arbitrary BiRefNet weights are not supported by this script. The preprocessing constants and mask normalization follow the documented rembg u2netp convention; inputs are resized to 320 square for inference and masks resized to original dimensions. Fine lettering and distressed artwork require manual correction; this small model is an economy option, not a fidelity guarantee. [rembg u2netp source](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py), [normalization reference](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/base.py).

The upstream rembg release location is `https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx`. This is a provenance pointer, not a download instruction or an approved digest. Obtain an approved artifact through the operator's normal review process, verify its actual license and provenance, then record its SHA-256 independently. Do not accept a digest obtained solely by hashing untrusted bytes as proof of authenticity. The companion requires that digest and loads the exact validated bytes; no checksum bypass exists. Model file limit is 64 MB. [Upstream model reference](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py).

Upstream U-2-Net declares Apache 2.0; rembg declares MIT. Preserve applicable license/NOTICE files with the operator-managed model/dependency package and verify checkpoint-specific terms. The project does not bundle model weights. [U-2-Net license](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE), [rembg license](https://github.com/danielgatis/rembg/blob/main/LICENSE.txt).

## Explicit operator configuration

Set these process-only variables in an approved Windows operator terminal; example values are placeholders:

```powershell
$env:BODY_STUDIO_LOCAL_MODEL_PATH = '<absolute reviewed path to u2netp.onnx>'
$env:BODY_STUDIO_LOCAL_MODEL_SHA256 = '<64 lowercase hex approved SHA-256>'
python -B scripts/body-studio/local-segmentation.py --probe
```

The probe opens no listener and uses only a synthetic neutral 320x320 image. It loads the pinned model on CPU, performs one inference, verifies the output mode/dimensions, and prints bounded JSON containing status, model digest, provider, and duration. A missing dependency, wrong model/hash, incompatible model contract or inference error fails closed without exposing paths or traceback details. A successful probe establishes only synthetic inference on that operator workstation. Assess responsiveness, available memory and representative synthetic tattoo quality separately.

Only after reviewing the probe and resource use, the operator may explicitly attest hardware approval and start the companion:

```powershell
$env:BODY_STUDIO_LOCAL_HARDWARE_PROBE_APPROVED = '1'
python -B scripts/body-studio/local-segmentation.py
```

The approval flag is operator attestation, not a cryptographic probe receipt. It must never be set automatically by the app. Leave it unset until accepted. Start in a supervised terminal and use Ctrl+C to stop. Validate exact listener ownership before use or shutdown; no automatic killing/restart loop is provided. No services were started by this development task.

## HTTP contract

- `GET http://127.0.0.1:8199/health`: read-only `{"ready":true}` after model initialization. Reports no paths, prompts or image content.
- `POST http://127.0.0.1:8199/segment`: exact Content-Type `image/png` and Content-Length required; raw still-PNG bytes, 1–10 MiB and at most 8,000,000 pixels. Chunked and compressed bodies are rejected.
- Success: `200 image/png`, grayscale `L` image at exact input dimensions. White means retain; black means remove. The app must read mask luminance, multiply by original alpha and preserve original RGB. An opaque grayscale PNG's alpha channel is not the mask.
- Requests must have exact Host `127.0.0.1:8199` and no Origin header. No CORS headers are provided; the authenticated application server calls the companion. Local OS processes can access loopback, so use only a trusted workstation and preserve authenticated owner checks in the app.
- Errors return fixed categories with no image contents or filesystem information. No HTTP request logging or image disk storage is performed. Health does not perform inference, cleanup or file writes.

One request is processed at a time with backlog 1 and at most two ONNX CPU threads. The socket read timeout is 10 seconds. The app must keep a bounded inference timeout and one in-flight owner request. Disconnecting/cancelling HTTP does not interrupt an ongoing CPU inference; work finishes before the next request is accepted. This companion is intended for trusted local bounded use, not a high-concurrency internet server.

## Verification and rollback

`python -B tests/test_local_segmentation.py` runs offline unittest contracts. It uses mock ONNX inference with real Pillow/NumPy, a temporary fixture artifact, digest rejection and PNG/mask checks. It does not validate the real network endpoint, real model or hardware. Do not describe those tests as live segmentation acceptance.

To disable, select the unavailable/local-only configuration in the application as documented by the provider configuration guide, stop only the exact supervised companion process, and clear its process-level variables. Originals remain preserved. Removing or replacing the operator-managed model/dependency environment is a separate reviewed cleanup action; no cleanup or package removal is automated.
