---
title: AI Media
sources:
  - modules/ai-media/README.md
  - modules/ai-media/module.toml
  - modules/ai-media/ts/src/config.mts
  - modules/ai-media/ts/src/provider.mts
  - modules/ai-media/ts/src/index.mts
  - modules/ai-media/py/src/launchwright/ai_media/__init__.py
  - modules/ai-media/py/src/launchwright/ai_media/provider.py
  - modules/ai-media/py/src/launchwright/ai_media/services/media.py
  - modules/ai-media/py/src/launchwright/ai_media/services/models.py
  - modules/ai-media/py/src/launchwright/ai_media/services/comfyui.py
  - modules/ai-media/py/src/launchwright/ai_media/services/comfy_server.py
  - modules/ai-media/py/src/launchwright/ai_media/services/comfy_models.py
  - modules/ai-media/py/src/launchwright/ai_media/services/openai_images.py
  - modules/ai-media/py/src/launchwright/ai_media/services/gemini_images.py
  - modules/ai-media/py/src/launchwright/ai_media/services/ledger.py
  - modules/ai-media/py/pyproject.toml
  - modules/ai-media/py/src/launchwright/ai_media/drivers/ffmpeg/contract.py
  - modules/ai-media/py/src/launchwright/ai_media/drivers/image/contract.py
  - modules/ai-media/py/src/launchwright/ai_media/drivers/stt/fake.py
  - modules/ai-media/py/src/launchwright/ai_media/drivers/guard/fake.py
  - modules/ai-media/py/src/launchwright/ai_media/testing/__init__.py
  - modules/ai-media/fixtures/models.toml
synced:
  commit: 9f0160f6a
  hash: sha256:8d28767963ee17947ed799febf1aaef00770e06403197b2adb41f35d2b3d77b9
---

# AI Media

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
  - [Driver Extras](#driver-extras)
- [Configuring Drivers](#configuring-drivers)
  - [The Model Table](#the-model-table)
- [Booting the Service](#booting-the-service)
- [Working With Media](#working-with-media)
  - [Encoding and Mixing Audio](#encoding-and-mixing)
  - [Transcribing](#transcribing)
  - [Speaking](#speaking)
  - [Generating Images and Video](#generating-images-and-video)
  - [Hosted Image Drivers](#hosted-image-drivers)
  - [Checking Content](#checking-content)
  - [Editing Images and Talking Video](#editing-images-and-talking-video)
  - [Comparing Likeness](#comparing-likeness)
- [The Usage Ledger](#the-usage-ledger)
- [Serving a Model](#serving-a-model)
- [Reading Results From TypeScript](#reading-results-from-typescript)
- [Errors](#errors)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `ai-media` module gives a Python worker one driver seam for each media task: ffmpeg, speech to
text, text to speech, image, image edit, video, talking video, a content guard and a likeness check.
A table in TOML picks the driver and the model of each role, so a model change is a data change and
not a code change. A served engine starts vLLM or SGLang and gives the `llm` module a local endpoint. The
module has the role `py`: the drivers run in Python. The TypeScript package is the dispatch
surface. It holds the result types and the config schema, so an API process can read what a worker
produced. This page builds the media worker of the `podcasts` project: it transcribes an episode,
reads a summary aloud, draws a cover and checks the cover.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add ai-media
```

`lw add` writes the entry `ai-media` in `launchwright.config.ts` and adds
`@launchwrighthq/ai-media` to `package.json`. The module has no `env.toml`. It has a TypeScript
side, so `lw add` does not write the Python package. Add `launchwright-ai-media` to the
dependencies of the Python worker, in `pyproject.toml`.

### Driver Extras {#driver-extras}

Two drivers load a heavy package on the first call. `faster-whisper` needs
`launchwright-ai-media[whisper]`. `diffusers` needs `launchwright-ai-media[diffusers]`. Without
the extra, the call raises `ai-media.extra.missing`. The `whisperx` driver needs the package
`whisperx`, and the `insightface` and `adaface` drivers need `insightface`, `onnxruntime` and
`opencv-python-headless`. The `local-classifier` guard needs `transformers`, `torch` and `pillow`.

## Configuring Drivers {#configuring-drivers}

The config section is `ai-media`. Python and TypeScript read the same keys. Each of the nine kinds
(`ffmpeg`, `stt`, `tts`, `image`, `image_edit`, `video`, `talking`, `guard`, `likeness`) takes a `default` driver name and a
`drivers.<name>` object for the settings of each driver. No key has a default, and a kind with no
driver is off. The `podcasts` worker uses local drivers:

```ts
modules: {
  // ...
  'ai-media': {
    modelsFile: 'models.toml',
    ffmpeg: { default: 'ffmpeg' },
    likeness: { default: 'insightface' },
    guard: { drivers: { 'openai-compatible': { baseUrl: 'http://127.0.0.1:8000/v1' } } },
    tts: { drivers: { 'openai-compatible': { baseUrl: 'http://127.0.0.1:8880/v1', sendLanguage: true } } },
    video: {
      drivers: {
        comfyui: {
          baseUrl: 'http://127.0.0.1:8188',
          graph: 'graphs/wan.json',
          bindings: { prompt: '6.text', seed: '3.seed' },
        },
      },
    },
    image: {
      drivers: {
        comfyui: {
          baseUrl: 'http://127.0.0.1:8188',
          graph: 'graphs/flux.json',
          bindings: { prompt: '6.text', seed: '31.seed', steps: '31.steps' },
        },
      },
    },
  },
},
```

The `comfyui` driver runs one graph in the ComfyUI API format. `bindings` maps a parameter name to
a node input, and it must bind `prompt`. A binding of `seed`, `negative_prompt` or `image` gives
the driver the matching capability. A missing or bad key fails boot with `BootError`. The error
names the key, for example `ai-media.stt.drivers.openai-compatible.baseUrl`.

### The Model Table {#the-model-table}

A role is one entry of the model table, written as `[<kind>.<role>]` with a `driver`, a `model` and
the options of the driver call in `extra`. Any other key of a role fails boot. The table lives in
`models.toml`. The `podcasts` table has a default transcriber, a
narrator voice for English and German, a default image model and a default guard:

```toml
[stt.default]
driver = "faster-whisper"
model = "large-v3"

[tts.narrator]
driver = "elevenlabs"
model = "eleven_multilingual_v2"
languages = ["en", "de"]
extra = { voice = "21m00Tcm4TlvDq8ikWAM" }

[tts.kokoro]
driver = "openai-compatible"
model = "kokoro"
extra = { voice = "af_heart" }

[image.default]
driver = "comfyui"
extra = { steps = 4 }

[video.default]
driver = "comfyui"
extra = { steps = 20 }

[guard.default]
driver = "openai-compatible"
model = "omni-moderation-latest"
```

A table can also sit inline under `models` in the config. An inline role replaces a role of the
same name from the file. The `elevenlabs` driver needs an `apiKey` in `tts.drivers.elevenlabs`, so
the worker adds it from its own secret source. The `openai-compatible` tts driver talks to a local
speech server such as Kokoro. It needs `baseUrl`, which ends with `/v1`. With `sendLanguage: true`,
it also sends the language, for a server that takes one (OpenAI does not). The `tts.kokoro` role has
no `languages`, so it serves a language that no other role takes. Boot builds every driver that the table names, so a
missing key fails before the first call.

## Booting the Service {#booting-the-service}

`AiMediaProvider` binds `AiMedia` at APP scope. `AiMedia` has one manager for each kind (`ffmpeg`,
`stt`, `tts`, `image`, `image_edit`, `video`, `talking`, `guard`, `likeness`), and it has calls by
role. The worker builds
the container once:

```python
from launchwright.ai_media import AiMedia, AiMediaProvider
from launchwright.kernel import make_container

settings = {
    "ai-media": {
        "modelsFile": "models.toml",
        "ffmpeg": {"default": "ffmpeg"},
        "likeness": {"default": "insightface"},
        "tts": {
            "drivers": {
                "elevenlabs": {"apiKey": elevenlabs_key},
                "openai-compatible": {"baseUrl": "http://127.0.0.1:8880/v1", "sendLanguage": True},
            }
        },
        "video": {
            "drivers": {
                "comfyui": {
                    "baseUrl": "http://127.0.0.1:8188",
                    "graph": "graphs/wan.json",
                    "bindings": {"prompt": "6.text", "seed": "3.seed"},
                }
            }
        },
        "guard": {"drivers": {"openai-compatible": {"baseUrl": "http://127.0.0.1:8000/v1"}}},
        "image": {
            "drivers": {
                "comfyui": {
                    "baseUrl": "http://127.0.0.1:8188",
                    "graph": "graphs/flux.json",
                    "bindings": {"prompt": "6.text", "seed": "31.seed", "steps": "31.steps"},
                }
            }
        },
    }
}
container = make_container([AiMediaProvider()], settings)
media = await container.get(AiMedia)
```

## Working With Media {#working-with-media}

The sections below process one episode file, `episode-12.wav`.

### Encoding and Mixing Audio {#encoding-and-mixing}

`media.ffmpeg.driver()` gives the ffmpeg driver. It has `probe`, `encode`, `cut` and `mix`. Each of
the last three takes `on_progress`, a callback that receives a `Progress`. `encode` takes a preset
name: `h264`, `h264-720p`, `h265`, `aac`, `mp3` or `wav16k`.

```python
from launchwright.ai_media import Track

ffmpeg = media.ffmpeg.driver()
info = ffmpeg.probe("episode-12.wav")
ffmpeg.encode("episode-12.wav", "episode-12.mp3", "mp3", on_progress=print)
ffmpeg.mix([Track("episode-12.mp3"), Track("jingle.mp3", volume=0.2)], "episode-12-final.m4a")
```

A run writes to `<name>.part<suffix>` and renames the file when it succeeds. A failed run leaves no
output file.

### Transcribing {#transcribing}

`media.transcribe` uses the driver and model of the role `stt.<role>`. The role defaults to
`default`. It returns a `Transcript` with `text`, `language`, `duration` and `segments`. Pass
`words=True` for the time of each word:

```python
transcript = media.transcribe("episode-12.wav", language="en", words=True)
print(transcript.text, transcript.duration)
```

The `whisperx` driver can also label each segment with a speaker, with `diarize = true` and an
`hfToken`. The `openai-compatible` driver reads the `speaker` field of a server that adds it, with
`speakers = true`.

### Speaking {#speaking}

`media.synthesize` picks the engine for a language from the `tts` roles. A language such as `de-DE`
matches an engine for `de`. Pass `engine` to name a role and `voice` to replace its voice. The
result is the audio file as bytes:

```python
from pathlib import Path

audio = media.synthesize(summary, language="en", audio_format="mp3")
Path("summary.mp3").write_bytes(audio)
```

A language that no role takes raises `ai-media.tts.no_engine`.

### Generating Images and Video {#generating-images-and-video}

`media.generate_image` returns PNG bytes, and `media.generate_video` returns MP4 bytes. Both take a
params object. A value of `None` keeps the value of the model or the graph. A side must be a
multiple of 8 from 8 to 8192 pixels:

```python
from launchwright.ai_media import ImageParams

cover = media.generate_image("a lighthouse at dawn", ImageParams(width=768, height=1024, seed=7))
```

`VideoParams` has `width` (default 832), `height` (default 480), `frames` (default 81), `fps`
(default 16), `steps`, `seed`, `guidance`, `negative_prompt`, `model`, `image` (the first frame as
PNG or JPEG bytes) and `extra`. `frames` runs from 1 to 1024, and `fps` is at least 1. The first
frame gives a video from an image, with a graph that binds `image`:

```python
from launchwright.ai_media import VideoParams

trailer = media.generate_video("the lighthouse at dawn, slow zoom", VideoParams(frames=48, fps=16, seed=7, image=cover))
Path("trailer.mp4").write_bytes(trailer)
```

A bad size or a bad frame count raises `ai-media.params.invalid`, and a blank prompt raises
`ai-media.input.empty`.

A `comfyui` driver runs the graph of its config. A second named driver holds another graph, for
example `image.drivers.portrait = { driver: 'comfyui', ... }`. For a workflow variant of one call,
`driver.comfy.run(values, graph=..., bindings=...)` runs that graph, or the JSON file at that path,
with those bindings. It gives the output files, and `first_file` of
`launchwright.ai_media.services.comfyui` picks one. A graph of a call that is not in the API
format, or whose bindings name no node input of it, raises `ai-media.params.invalid`. A graph
that loads a file of one call, such as a LoRA, needs that file in the models folder of the ComfyUI
server. Set `modelsRoot` on the driver to that folder, such as `/weights/comfyui`.
`stage_model(path, folder)` links the file to `<modelsRoot>/<folder>/lw/<sha256 12>-<name>`, or
copies it when the link crosses devices. It returns the name that the loader input takes. Bind
that input and pass the name in `extra`:

```python
driver = media.image.driver("portrait")
lora = driver.comfy.stage_model(weights_folder / "style.safetensors", "loras")
cover = driver.generate("a lighthouse at dawn", ImageParams(extra={"lora": lora}))
```

Here the driver binds `lora` to `40.lora_name` of a `LoraLoader` node. The name holds the content
hash, so the same file gives the same name. A driver without `modelsRoot` raises
`ai-media.comfyui.models_root`, and a folder with `..` or an absolute path raises
`ai-media.comfyui.models_folder`.

### Hosted Image Drivers {#hosted-image-drivers}

The `image` and `image_edit` kinds also have two hosted drivers: `openai-compatible` and `gemini`.
They replace the image drivers that the `llm` module had. The `podcasts` worker adds a hosted role
for covers:

```toml
[image.hosted]
driver = "openai-compatible"
model = "gpt-image-1"

[image_edit.hosted]
driver = "gemini"
model = "gemini-2.5-flash-image"
```

```python
cover = media.generate_image("a lighthouse at dawn", ImageParams(width=1024, height=1024), role="hosted")
```

| Driver | Calls | Size | Keys |
|---|---|---|---|
| `openai-compatible` | `images/generations` and `images/edits` of the OpenAI images API | `<width>x<height>` | `baseUrl` (default `https://api.openai.com/v1`), `apiKey`, `model` (default `gpt-image-1`), `timeout` |
| `gemini` | `:generateContent` with the `IMAGE` modality. A model whose name starts with `imagen` goes through `:predict`. | An aspect ratio. The model picks the pixels. | `baseUrl` (default `https://generativelanguage.googleapis.com/v1beta`), `apiKey`, `model` (default `gemini-2.5-flash-image`), `timeout` |

The keys go in `image.drivers.<driver>` and `image_edit.drivers.<driver>`. The `openai-compatible`
`image_edit` driver has the capability `mask`. A `dall-e` model gets `response_format = "b64_json"`.
The `gemini` driver sends the key in the `x-goog-api-key` header. An `imagen` model cannot edit, and
an edit with it raises `ai-media.params.invalid`.

A hosted driver has no seed, step count or strength, and sends none of them. It refuses a
`negative_prompt` with `ai-media.capability.missing`. An answer that is not a PNG raises
`ai-media.output.invalid`.

### Checking Content {#checking-content}

`media.moderate` checks a text or an image with the `guard` role. A `str` is a text, and `bytes` is
an image. The `Verdict` has `allowed`, `categories`, `scores` and `reason`:

```python
verdict = media.moderate(cover)
if not verdict.allowed:
    raise RuntimeError(f"the cover failed the content guard: {verdict.categories}")
```

The `local-classifier` guard checks images only, in the process. It runs a Hugging Face
`image-classification` pipeline (default model `Falconsai/nsfw_image_detection`). `blocked` maps a
label to the score from which the label blocks an image (default `{ nsfw = 0.5 }`). A text raises
`ai-media.capability.missing`.

`loader` picks the model code of the guard, and every loader gives the same `Verdict`:

| `loader` | Default model | Labels | Blocks by default |
|---|---|---|---|
| `pipeline` (default) | `Falconsai/nsfw_image_detection` | The labels of the classifier | `nsfw` from 0.5 |
| `shieldgemma2` | `google/shieldgemma-2-4b-it` | `dangerous`, `sexual` and `violence`, each with the probability of a violation | Each label from 0.5 |
| `llamaguard` | `meta-llama/Llama-Guard-4-12B` | `unsafe` and each hazard category of the answer, such as `S1`, with the score 1.0 | `unsafe` |

`model` and `blocked` of the config replace these defaults.

### Editing Images and Talking Video {#editing-images-and-talking-video}

`media.edit_image` takes a source image and an instruction, and returns PNG bytes. In
`ImageEditParams`, `strength` runs from 0 (keep the source) to 1. A `mask` is a PNG of the source
size, and only its white area changes:

```python
from launchwright.ai_media import ImageEditParams

night_cover = media.edit_image(cover, "the same lighthouse at night", ImageEditParams(strength=0.6, seed=7))
```

`media.animate_talking` takes a portrait and an audio clip, and returns an MP4 of the portrait that
speaks the clip. The length of the video follows the audio. `TalkingParams.prompt` guides the
motion:

```python
from launchwright.ai_media import TalkingParams

teaser = media.animate_talking(Path("host.jpg").read_bytes(), audio, TalkingParams(seed=7))
Path("teaser.mp4").write_bytes(teaser)
```

The `comfyui` drivers of both kinds upload the files through `/upload/image` before they run the
graph. The `image_edit` bindings must bind `prompt` and `image`, and a `mask` binding gives the
capability `mask`. The `talking` bindings must bind `image` (a `LoadImage` input) and `audio` (a
`LoadAudio` input). The audio clip goes up as `lw-speech.<suffix>`. `speechUpload` of the
`talking` driver sets another upload name, for a graph that reads a fixed file name.

### Comparing Likeness {#comparing-likeness}

`media.compare_likeness` tells how much a candidate looks or sounds like a reference person, for
example a generated host image against the photo of a consenting host. `score` runs from 0 to 1.
`match` is true when `score` reaches `threshold`:

```python
result = media.compare_likeness("host.jpg", cover, modality="face", threshold=0.5)
print(result.score, result.match)
```

An input with no face raises `ai-media.likeness.no_subject`. The `insightface` driver compares
faces only. It has no `voice` capability.

The `model` of `insightface` is a pack name or a pack folder. A value with a path separator, such
as `/weights/sets/portraits/antelopev2`, is the folder that holds the ONNX files, so nothing
downloads. A missing folder raises `ai-media.input.not_found`, and a folder with no ONNX file
raises `ai-media.input.invalid`. The driver also gives each face of one image as a `DetectedFace`
with `embedding`, `box` as `(x1, y1, x2, y2)` in pixels, and `age` in years. `age` is `None` when
the pack has no age model:

```python
faces = media.likeness.driver("insightface").faces(cover)
print([(face.box, face.age) for face in faces])
```

The `adaface` driver compares faces with an AdaFace model in an ONNX file (`model`, required). An
InsightFace detector pack (`detector`, default `buffalo_l`) finds each face, and the driver aligns
it to a 112x112 crop. Its default `threshold` is 0.4, a first value to tune on face pairs of your
product.

## The Usage Ledger {#the-usage-ledger}

`transcribe`, `synthesize`, `generate_image` and `edit_image` of `AiMedia` write one row per call
to `llm_calls`, the usage ledger of the `llm` module. The `llm` console then shows every call and
its cost. A direct call of a driver writes no row.

The ledger is on when the settings hold a section `llm`, `db.url` is set and `llm.ledger.enabled`
is not false. It needs the extra `launchwright-ai-media[ledger]`, which installs `launchwright-llm`.
Without the extra, boot raises `ai-media.ledger.extra`.

```toml
dependencies = ["launchwright-ai-media[ledger]"]
```

| Column | Value |
|---|---|
| `task` | `ai-media.<kind>.<role>`, such as `ai-media.stt.default` |
| `modality` | The kind: `stt`, `tts`, `image` or `image_edit` |
| `profile` | The role |
| `driver`, `model` | The driver and the model of the call |
| Usage | `audio_ms` for an stt row, the characters of the text for a tts row, one image for an image row |

The cost comes from `llm_prices` by driver and model, as for a chat call. Set a rate with
`lw llm prices set <driver> <model> --image <usd>`, `--kchars <usd>` or `--minute <usd>`. A failed
call writes a row with the status `error` and the error code. A lost row is logged, and the result
of the call stands. [LLM Calls](llm-calls.md#the-ledger-and-prices) describes the table and the
prices.

## Serving a Model {#serving-a-model}

A served engine runs `vllm serve` as a child process of the worker. `ai-media.served.<name>` holds
its settings: `model` (required), `port` (default 8000), `host` (default `127.0.0.1`),
`startupTimeout` (default 900 s) and the vLLM options. With `family = "sglang"`, the engine runs
`python -m sglang.launch_server --model-path <model>`, and `binary` names another interpreter.
`gpuMemoryUtilization` then goes as `--mem-fraction-static`, `maxModelLen` as `--context-length`
and `tensorParallelSize` as `--tp-size`. `media.served(name)` gives a
`ServedEngine`. Each call with one name gives the same engine:

```python
engine = media.served("chat")
engine.start()
settings["llm"]["profiles"]["local"] = engine.llm_profile()
```

`start()` waits until `GET /health` and `GET /v1/models` answer with the served model. A process
that exits first raises `ai-media.served.exited`, and no answer in time raises
`ai-media.served.timeout`. Both stop the process first. `stop()` sends SIGTERM, then SIGKILL after
30 seconds, and `with engine:` starts and stops it. `llm_profile()` gives an `openai-compatible`
profile of the `llm` module with `baseUrl` and `defaultModel`.

> [!NOTE]
> The engine has no API key, so it listens on loopback. Each replica that needs the engine starts
> its own process.

A GPU worker that runs a `comfyui` driver starts the ComfyUI server with `ComfyServer`. Its
settings are `command` (the argv, required), `host` (default `127.0.0.1`), `port` (default 8188),
`readyPath` (default `/system_stats`), `startupTimeout` (default 900 s) and `pollSeconds`
(default 2 s):

```python
from launchwright.ai_media import ComfyServer

comfy = ComfyServer({
    "command": ["python", "/opt/comfyui/main.py", "--listen", "127.0.0.1", "--port", "8188"],
    "port": 8188,
})
with comfy:
    cover = media.generate_image("a lighthouse at dawn")
```

`start()` spawns the command and waits until the ready path answers 200. A process that exits
first raises `ai-media.comfyui.exited`, and no answer in time raises
`ai-media.comfyui.start_timeout`. Both stop the process first. A command that cannot start raises
`ai-media.comfyui.spawn`. `stop()` sends SIGTERM, then SIGKILL after 30 seconds. `base_url` is
the URL that the `baseUrl` of the driver names.

The server can run with its own environment and under supervision:

| Key | Default | Behavior |
|---|---|---|
| `passEnv` | `PATH`, `HOME`, `LANG`, `LC_*`, `TMPDIR`, `LD_LIBRARY_PATH`, `PYTHONPATH`, `VIRTUAL_ENV`, `CUDA_*`, `NVIDIA_*`, `HF_*` | The variables of this process that the server gets: a name, or a prefix that ends in `*`. Custom nodes are third-party code, so the default keeps out the broker token, the join key and every cloud key. `["*"]` passes every variable. |
| `withholdEnv` | `[]` | The server does not get a variable of `passEnv` that this list names. A name that ends in `*` is a prefix, for example `["HF_TOKEN"]`. |
| `env` | `{}` | Variables for the server, added after `withholdEnv`. |
| `cwd` | none | The server starts in this folder. A missing folder raises `ai-media.comfyui.spawn`. |
| `logFile` | none | The stdout and stderr of the server are appended to this file, and the parent folder is made. The file has mode 0600, because it holds prompts and file names. The operator rotates it. Without the key, the output goes to the output of this process. |
| `restart.maxRestarts` | `0` | The restarts after a failure. `0` restarts nothing. |
| `restart.backoffSeconds` | `5` | The wait before the first restart. Each further restart doubles it. |
| `restart.backoffMaxSeconds` | `300` | The longest wait before a restart. |
| `restart.stableSeconds` | `600` | A server that stayed ready this long starts its restart count again. |
| `watchSeconds` | `0` | Above 0: after `start()`, a daemon thread runs `check()` at this interval until `stop()` or state `failed`. |

`check()` is one supervision pass. It returns the `state`: `stopped`, `starting`, `ready`, `down`
or `failed`. It marks a `ready` server `down` when its process exited or its ready probe fails,
and it ends that process. It starts a `down` server again after the backoff. The server is then
`starting` until a later `check()` sees it ready, exited or over `startupTimeout`. A server that
went down more than `maxRestarts` times is `failed` and stays down until the next `start()`.

Each change to `down` or `failed` logs `ai-media.comfyui.down` on the logger
`launchwright.ai_media`, with `reason`, `state` and `restarts`. `check()` reads the injected
`clock` and sleeps nothing, so a test steps it. Without `watchSeconds`, the caller runs `check()`.
The server is a child of one replica process, so each replica supervises its own.

`require()` raises `ai-media.comfyui.unavailable` unless the state is `ready`. Its context holds
`state` and `retryable: true`, so the caller can try again later or on another host:

```python
comfy = ComfyServer({
    "command": ["python", "main.py", "--listen", "127.0.0.1", "--port", "8188"],
    "cwd": "/opt/comfyui",
    "withholdEnv": ["HF_TOKEN"],
    "logFile": "/var/log/podcasts/comfyui.log",
    "restart": {"maxRestarts": 5},
    "watchSeconds": 10,
})
comfy.start()
comfy.require()  # before each call of the driver
```

## Reading Results From TypeScript {#reading-results-from-typescript}

The TypeScript package `@launchwrighthq/ai-media` runs no driver. It exports the types of the
results and the params, with the field names of the Python dataclasses. The JSON of a Python
result, made with `dataclasses.asdict`, has the type with no mapping. The package also exports
`aiMediaConfig` (the zod schema of the section), `aiMediaProvider` (it validates the section at
boot) and `AI_MEDIA_CONFIG` (the token of the validated section).

The module ships no job kind contract yet. A TS caller that needs a transcript or an image
dispatches a kind that its own Python app owns, and the handler of that kind calls `AiMedia`.
[Project Structure](../getting-started/project-structure.md#ts-asks-python-for-work) shows the
contract file and both sides. The API process then reads the result:

```ts
import type { Transcript, Verdict } from '@launchwrighthq/ai-media';

const transcript = (await response.json()) as Transcript;
console.log(transcript.text);
```

## Errors {#errors}

Every error is a `LaunchwrightError` with a code that starts with `ai-media.`. An HTTP error keeps
the status and 300 characters of the body, never a header value. The codes of this page are
`ai-media.extra.missing`, `ai-media.tts.no_engine`, `ai-media.params.invalid`,
`ai-media.input.empty`, `ai-media.input.not_found` (a missing file) and
`ai-media.likeness.no_subject`.

> [!NOTE]
> A role name that the table does not hold raises `ai-media.model.unknown` when you pass it to a call.

## Testing {#testing}

Every kind has a `fake` driver. The `stt` fake gives a fixed two-sentence transcript. The `guard`
fake blocks a text that holds `hurt` or `kill`, and allows every image. The `image` fake gives a
one-colour PNG. A test builds `AiMedia` from a mapping and needs no GPU and no service:

```python
from pathlib import Path

from launchwright.ai_media import AiMedia, ImageParams


def media() -> AiMedia:
    return AiMedia({"stt": {"default": "fake"}, "image": {"default": "fake"}, "guard": {"default": "fake"}})


def test_transcribe_reads_the_episode(tmp_path: Path) -> None:
    episode = tmp_path / "episode-12.wav"
    episode.write_bytes(b"RIFF")

    transcript = media().transcribe(episode)

    assert "fake transcriber" in transcript.text


def test_moderate_blocks_a_violent_summary() -> None:
    verdict = media().moderate("They kill the host.")

    assert not verdict.allowed
    assert verdict.categories == ("violence",)


def test_generate_image_returns_a_png() -> None:
    cover = media().generate_image("a lighthouse", ImageParams(width=64, height=64))

    assert cover.startswith(b"\x89PNG")
```

`launchwright.ai_media.testing` has the contract suites for a driver of your own: `FFMPEG_CONTRACT`,
`STT_CONTRACT`, `tts_contract(voice)`, `IMAGE_CONTRACT`, `IMAGE_EDIT_CONTRACT`, `VIDEO_CONTRACT`,
`TALKING_CONTRACT`, `GUARD_CONTRACT` and `LIKENESS_CONTRACT`. HTTP drivers replay recorded replies,
and the ffmpeg driver runs against stub binaries, so no test loads a model or calls a live service.
The face drivers and the `local-classifier` guard take an embedder or a classifier that the test
supplies. A test of a served engine copies a stub `vllm` binary into `tmp_path` and starts the
copy on a free loopback port, so `[testing] binaries` of the module does not list `vllm`.

## Reference {#reference}

- [Module ai-media](../reference/modules/ai-media.md): the config keys and the driver kinds.
- [Driver kind ffmpeg](../reference/drivers/ai-media-ffmpeg.md),
  [stt](../reference/drivers/ai-media-stt.md), [tts](../reference/drivers/ai-media-tts.md),
  [image](../reference/drivers/ai-media-image.md),
  [image_edit](../reference/drivers/ai-media-image-edit.md),
  [video](../reference/drivers/ai-media-video.md),
  [talking](../reference/drivers/ai-media-talking.md),
  [guard](../reference/drivers/ai-media-guard.md) and
  [likeness](../reference/drivers/ai-media-likeness.md): the driver contracts.
- [LLM Calls](llm-calls.md): the TypeScript and Python module for chat calls, and the ledger table that this module writes to.
- [GPU Fleet](gpu-fleet.md): the modules that run these models on rented GPUs.
