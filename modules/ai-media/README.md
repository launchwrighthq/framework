# ai-media

Role: `py`. TS has the dispatch surface: job kinds, payload and result types, config.

`launchwright-ai-media` gives Python workers one driver seam per media task: ffmpeg, speech to
text, text to speech, image, image edit, video, talking video, content guard and likeness. A model
table in TOML picks the driver and the model for each role, so a model change is a data change. A
served engine starts vLLM and gives `llm` an OpenAI-compatible endpoint.

`@launchwrighthq/ai-media` is the TS side. It holds only the contract types, the zod schema of the
`ai-media` config section and a provider that validates the section. The drivers run in Python.

## What it gives

| Part | Python | Notes |
|---|---|---|
| Service | `AiMedia` | The managers `ffmpeg`, `stt`, `tts`, `image`, `image_edit`, `video`, `talking`, `guard`, `likeness`, plus calls by role: `transcribe`, `synthesize`, `generate_image`, `edit_image`, `generate_video`, `animate_talking`, `moderate`, and `compare_likeness` with the default likeness driver. `served(name)` gives a served engine |
| Served engine | `ServedEngine` | One `vllm serve` process: `start`, `stop`, `ready`, `command`, `base_url` and `llm_profile` |
| ComfyUI server | `ComfyServer`, `ComfyServerSettings` | One ComfyUI process: `start` waits for 200 on `readyPath`, `stop`, `ready`, `base_url` |
| Provider | `AiMediaProvider` | Binds `AiMedia` at APP scope. Boot builds each configured driver and each driver that the model table names |
| Model table | `ModelTable`, `ModelChoice` | `[<kind>.<role>]` entries with `driver`, `model` and the options in `extra` |
| tts registry | `TtsRegistry` | Engines keyed `(language, engine)`. `fr-FR` matches an engine for `fr` |
| ffmpeg progress | `ProgressParser` | Reads the `-progress pipe:1` stream |
| Contract suites | `launchwright.ai_media.testing` | `FFMPEG_CONTRACT`, `STT_CONTRACT`, `tts_contract(voice)`, `IMAGE_CONTRACT`, `IMAGE_EDIT_CONTRACT`, `VIDEO_CONTRACT`, `TALKING_CONTRACT`, `GUARD_CONTRACT`, `LIKENESS_CONTRACT` |

The TS package exports `MediaInfo`, `Progress`, `Transcript`, `Segment`, `Word`, `Verdict`, `Likeness`,
`ImageParams`, `ImageEditParams`, `VideoParams`, `TalkingParams`, `ModelChoice`, the driver
interfaces, `aiMediaConfig`,
`aiMediaProvider` and `AI_MEDIA_CONFIG`. The field names are those of the Python dataclasses. The
JSON of a Python result (`dataclasses.asdict`) has the TS type with no mapping.

## Drivers

| Kind | Contract | Drivers | Capabilities |
|---|---|---|---|
| `ffmpeg` | `probe`, `encode`, `cut`, `mix`, each with `on_progress` | `ffmpeg`, `fake` | `copyCut` |
| `stt` | `transcribe(audio, language, model, words) -> Transcript` | `faster-whisper`, `whisperx`, `openai-compatible`, `fake` | `words`, `speakers` |
| `tts` | `synthesize(text, voice, language) -> bytes`, `clone_voice` | `openai-compatible`, `elevenlabs`, `fake` | `clone` |
| `image` | `generate(prompt, ImageParams) -> PNG bytes` | `diffusers`, `comfyui`, `openai-compatible`, `gemini`, `fake` | `seed`, `negativePrompt` |
| `image_edit` | `edit(image, prompt, ImageEditParams) -> PNG bytes` | `comfyui`, `openai-compatible`, `gemini`, `fake` | `seed`, `mask` |
| `video` | `generate(prompt, VideoParams) -> MP4 bytes` | `comfyui`, `fake` | `seed`, `imageToVideo` |
| `talking` | `animate(portrait, audio, TalkingParams) -> MP4 bytes` | `comfyui`, `fake` | `seed`, `prompt` |
| `guard` | `check(text or image bytes) -> Verdict` | `openai-compatible`, `local-classifier`, `fake` | `text`, `image` |
| `likeness` | `compare(reference, candidate, modality, threshold) -> Likeness` | `insightface`, `adaface`, `fake` | `face`, `voice` |

- An ffmpeg run writes to `<name>.part<suffix>` and renames the file on success. A failed run
  leaves no output file.
- `faster-whisper` needs the extra `launchwright-ai-media[whisper]`. `diffusers` needs the extra
  `launchwright-ai-media[diffusers]`. The package loads on the first call. Without it, the call
  raises `ai-media.extra.missing`.
- `whisperx` needs the package `whisperx` (`pip install whisperx`). It transcribes in batches,
  aligns each word with a wav2vec2 model of the language, and with `diarize = true` labels each
  segment and word with a pyannote speaker. `diarize` needs `hfToken`. A token the aligner cannot
  time (such as a number) gets the end time of the word before it.
- `likeness` tells how much a candidate looks or sounds like a reference person, for example a
  generated image against a reference photo. `score` is from 0 to 1 (the best
  cosine of a reference face and a candidate face; a negative cosine counts as 0), and `match` is
  `score >= threshold`. An input with no face raises `ai-media.likeness.no_subject`.
- `insightface` compares faces with an InsightFace model pack (default `buffalo_l`). It needs
  `pip install insightface onnxruntime opencv-python-headless`. It has no `voice` capability. The
  `fake` driver matches the same bytes and finds no face in a black image.
- `adaface` compares faces with an AdaFace model in an ONNX file (`model`, required). An
  InsightFace detector pack (`detector`, default `buffalo_l`) finds each face and its landmarks.
  The driver aligns each face to a 112x112 crop and gives the model BGR pixels scaled to -1..1 in
  NCHW order. It needs the same packages as `insightface` and has no `voice` capability. The
  default `threshold` is 0.4, a first value to tune on your own face pairs.
- `local-classifier` is a guard for images only, such as a `guard.image` role. It
  runs a Hugging Face `image-classification` pipeline in the process (default model
  `Falconsai/nsfw_image_detection`). `blocked` maps a label to the score from which the label
  blocks an image (default `{ nsfw = 0.5 }`). It needs `pip install transformers torch pillow`. A
  text raises `ai-media.capability.missing`.
- `image_edit` takes a source image and an instruction. `strength` is from 0 (keep the source) to
  1. A `mask` is a PNG of the source size, and only the white area changes.
- `talking` takes a portrait and an audio clip and gives a video of the portrait that speaks the
  clip. The length of the video follows the audio. `prompt` guides the motion.
- The `openai-compatible` stt driver takes OpenAI, Groq, vLLM and a self-hosted Whisper server.
  With `speakers = true` it reads the `speaker` field that such a server adds. It asks for
  `verbose_json`. A model that gives only `json`, such as `gpt-4o-transcribe`, takes the option
  `response_format = "json"` and gives the text with no segments.
- The `openai-compatible` image and image_edit drivers call `images/generations` and
  `images/edits` of the OpenAI images API. The size goes as `<width>x<height>`. The image_edit
  driver has the capability `mask`. A `dall-e` model gets `response_format = "b64_json"`.
- The `gemini` image and image_edit drivers call the Gemini API. A model whose name starts with
  `imagen` goes through `:predict` and cannot edit (`ai-media.params.invalid`). Any other model
  goes through `:generateContent` with the `IMAGE` modality. The size goes as an aspect ratio,
  and the model picks the pixels. The key goes in the `x-goog-api-key` header.
- A hosted image driver has no seed, step count or strength, and sends none of them. It refuses a
  `negative_prompt` with `ai-media.capability.missing`. An answer that is not a PNG raises
  `ai-media.output.invalid`.
- A `comfyui` driver runs one graph in the API format. `bindings` maps a param name to a node
  input. A binding of `seed`, `negative_prompt` or `image` gives the matching capability.
- A `comfyui` driver with `modelsRoot` (the models folder of the ComfyUI server) stages a model
  file of one call: `driver.comfy.stage_model(path, folder)` links `path` to
  `<modelsRoot>/<folder>/lw/<sha256 12>-<name>`, or copies it across devices, and returns
  `lw/<sha256 12>-<name>`, the name a `LoraLoader` input takes. Bind that input and pass the name
  in `ImageParams.extra`. No `modelsRoot` raises `ai-media.comfyui.models_root`, and a folder with
  `..` or an absolute path raises `ai-media.comfyui.models_folder`. A workflow variant is a second
  named driver (`drivers.<name> = { driver = "comfyui", ... }`), not a param of one call.
- The `comfyui` image_edit driver uploads the source image through `/upload/image` and binds its
  name to `image`. The bindings must bind `prompt` and `image`. A `mask` binding gives the
  capability `mask`, and the mask goes up as a second file.
- The `comfyui` talking driver uploads the portrait and the audio clip and binds their names to
  `image` (a `LoadImage` input) and `audio` (a `LoadAudio` input). Both bindings are required. A
  `prompt` binding gives the capability `prompt`. A binding of `width`, `height` or `fps` takes
  the param.
- Every error is a `LaunchwrightError` with a code that starts with `ai-media.`. An HTTP error
  keeps the status and 300 characters of the body. It never keeps a header value.

## Usage ledger

`transcribe`, `synthesize`, `generate_image` and `edit_image` of `AiMedia` write one row per
call to `llm_calls`, the usage ledger of the `llm` module. The console of `llm` then shows every
call and its cost. A direct call of a driver writes no row.

- The ledger is on when the settings hold a section `llm`, `db.url` is set and
  `llm.ledger.enabled` is not false. It needs the extra `launchwright-ai-media[ledger]`, which
  installs `launchwright-llm`. Without the extra, boot raises `ai-media.ledger.extra`.
- A row has `task` `ai-media.<kind>.<role>`, `modality` the kind, `profile` the role, and the
  driver and model of the call. An stt row holds `audio_ms`, a tts row bills the characters of
  the text, and an image row holds one image.
- The cost comes from `llm_prices` by driver and model, as for a chat call. A failed call writes a
  row with `status = 'error'` and the error code. A lost row is logged, and the result stands.

## Served engines

A served engine runs `vllm serve` as a child process. `ai-media.served.<name>` holds its settings.
`AiMedia.served(name)` gives a `ServedEngine`, which does not start until a call to `start`.
Each call with one name gives the same engine, so `stop` ends the process that `start` spawned.

- `start()` spawns the command and polls `GET /health` and `GET /v1/models` every `pollSeconds`.
  The engine is ready when both answer and the model list holds the served model name.
- A process that exits first raises `ai-media.served.exited` with the exit code. No ready answer
  within `startupTimeout` seconds raises `ai-media.served.timeout`. Any error of the wait, these
  two included, stops the process before `start` raises it.
- `stop()` sends SIGTERM, and SIGKILL after 30 seconds. `with engine:` starts and stops it.
- `base_url` is `http://<host>:<port>/v1`. A host of `0.0.0.0` or `::` gives `127.0.0.1`.
- `llm_profile()` gives the profile of section `llm` that calls the engine:
  `{ driver: 'openai-compatible', baseUrl, defaultModel }`. The engine has no API key, so it
  listens on loopback by default.

```python
engine = media.served("chat")
engine.start()
settings["llm"]["profiles"]["local"] = engine.llm_profile()
```

Each replica that needs the engine starts its own process: a served engine holds no shared state.

## ComfyUI server

`ComfyServer(settings)` starts the ComfyUI server of a GPU worker. The settings are `command`
(argv, required), `host` (default `127.0.0.1`), `port` (default 8188), `readyPath` (default
`/system_stats`), `startupTimeout` (default 900 s) and `pollSeconds` (default 2 s). `start()`
spawns the command and waits for 200 on the ready path. A process that exits first raises
`ai-media.comfyui.exited`, no answer in time raises `ai-media.comfyui.start_timeout`, and a command
that cannot start raises `ai-media.comfyui.spawn`. `stop()` sends SIGTERM, then SIGKILL after 30
seconds, and `with server:` starts and stops it. `ServedEngine` and `ComfyServer` share one spawn,
wait and stop code path (`services/process.py`).

## Config keys

Section `ai-media`. Python and TS read the same keys.

| Key | Meaning |
|---|---|
| `<kind>.default` | The default driver of a kind (`ffmpeg`, `stt`, `tts`, `image`, `image_edit`, `video`, `talking`, `guard`, `likeness`). Without it, the kind takes the driver of the `default` role of the model table. A kind with neither is off |
| `<kind>.drivers.<name>` | The config of one driver (keys below) |
| `models.<kind>.<role>` | A role of the model table, inline: `driver`, `model`, `languages` (tts) and `extra`, the options of the driver call. Any other key fails boot with `config.key.unknown` |
| `modelsFile` | A TOML file with the same shape as `models`. An inline role replaces a file role of the same name |
| `served.<name>` | One served engine (keys below) |

| Driver | Keys |
|---|---|
| `ffmpeg` | `binary` (default `ffmpeg`), `ffprobe` (default `ffprobe`), `threads`, `presets.<name>` (`videoCodec`, `crf`, `speed`, `pixFmt`, `audioCodec`, `audioBitrate`, `maxHeight`, `extra`) |
| stt `faster-whisper` | `model` (default `large-v3`), `device`, `computeType`, `beamSize`, `vadFilter`, `downloadRoot` |
| stt `whisperx` | `model` (default `large-v3`), `device` (default `cuda`), `computeType` (default `float16`), `batchSize`, `downloadRoot`, `diarize`, `hfToken` (required with `diarize`), `minSpeakers`, `maxSpeakers` |
| stt `openai-compatible` | `baseUrl` (required, ends with `/v1`), `apiKey`, `model`, `timeout`, `words`, `speakers` |
| likeness `insightface` | `model` (default `buffalo_l`), `root`, `providers`, `ctxId`, `detSize` (default 640), `threshold` (default 0.45) |
| likeness `adaface` | `model` (required, the ONNX file), `detector` (default `buffalo_l`), `root`, `providers`, `ctxId`, `detSize` (default 640), `threshold` (default 0.4) |
| likeness `fake` | `threshold` (default 0.8) |
| tts `openai-compatible` | `baseUrl` (required), `apiKey`, `model`, `timeout`, `sendLanguage` |
| tts `elevenlabs` | `apiKey` (required), `baseUrl`, `model`, `timeout`, `voiceSettings` |
| image and image_edit `openai-compatible` | `baseUrl` (default `https://api.openai.com/v1`), `apiKey`, `model` (default `gpt-image-1`), `timeout` |
| image and image_edit `gemini` | `baseUrl` (default `https://generativelanguage.googleapis.com/v1beta`), `apiKey`, `model` (default `gemini-2.5-flash-image`), `timeout` |
| image `diffusers` | `model` (required), `pipeline`, `device`, `dtype`, `steps`, `guidance`, `cacheDir` |
| image and video `comfyui` | `baseUrl`, `graph` (a file path or the graph), `bindings` (required, must bind `prompt`), `outputNode`, `apiKey`, `modelsRoot` (the folder of `stage_model`), `pollSeconds`, `timeout` |
| image_edit `comfyui` | The keys of image `comfyui`. `bindings` must bind `prompt` and `image` |
| talking `comfyui` | The keys of image `comfyui`. `bindings` must bind `image` and `audio` |
| guard `openai-compatible` | `baseUrl` (required), `apiKey`, `model`, `timeout`, `images`, `thresholds.<category>` |
| guard `local-classifier` | `model` (default `Falconsai/nsfw_image_detection`), `device`, `blocked.<label>` (default `nsfw = 0.5`) |
| `served.<name>` | `model` (required), `servedModelName`, `binary` (default `vllm`), `host` (default `127.0.0.1`), `port` (default 8000), `gpuMemoryUtilization`, `maxModelLen`, `tensorParallelSize`, `dtype`, `args`, `startupTimeout` (default 900 s), `pollSeconds` (default 2 s) |

A missing or bad key fails boot with `BootError`. The error names the module `ai-media`, the
key (for example `ai-media.stt.drivers.openai-compatible.baseUrl`) and the env file.

## Example

```toml
# models.toml
[stt.default]
driver = "faster-whisper"
model = "large-v3"

[tts.studio]
driver = "elevenlabs"
model = "eleven_multilingual_v2"
languages = ["en", "fr"]
extra = { voice = "21m00Tcm4TlvDq8ikWAM" }

[image.default]
driver = "comfyui"
extra = { steps = 4 }
```

```python
from pathlib import Path

from launchwright.ai_media import AiMedia, AiMediaProvider, ImageParams, Track
from launchwright.kernel import make_container

settings = {
    "ai-media": {
        "modelsFile": "models.toml",
        "ffmpeg": {"default": "ffmpeg"},
        "tts": {"drivers": {"elevenlabs": {"apiKey": elevenlabs_key}}},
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

media.ffmpeg.driver().encode("in.mov", "web.mp4", "h264", on_progress=print)
text = media.transcribe("web.mp4", words=True)
Path("speech.mp3").write_bytes(media.synthesize(text.text, language="fr"))
media.ffmpeg.driver().mix([Track("speech.mp3"), Track("music.mp3", volume=0.2)], "mix.m4a")
poster = media.generate_image("a lighthouse at dawn", ImageParams(width=768, height=1024, seed=7))
if not media.moderate(poster).allowed:
    raise RuntimeError("the poster failed the content guard")
```

## Tests

`py/tests` runs each contract suite against the fake driver and each real driver. HTTP drivers
replay the recorded replies in `fixtures/http` through respx. The ffmpeg driver runs the stub
binaries in `py/tests/support/bin` (an `integration` test), which print `-progress` blocks and
ffprobe JSON. The
faster-whisper and diffusers drivers run with model objects that the tests supply. The whisperx
driver runs with a fake `whisperx` backend (`backend=`) that gives segments, aligned words and
speaker turns. The insightface and adaface drivers run with an embedder that the test supplies
(one hash vector per image). The local-classifier driver runs with a classifier that the test
supplies. The image_edit and talking `comfyui` drivers replay `fixtures/http/comfyui-image-edit.json`
and `comfyui-talking.json`. The served engine replays `fixtures/http/vllm-served.json` with a fake
process (unit). The `integration` test copies the stub `py/tests/support/bin/vllm` into
`tmp_path` and starts the copy on a free loopback port, so `[testing] binaries` does not list
`vllm`. In that test, the `llm_profile()` of the engine builds an `llm` profile, and the
`openai-compatible` chat driver of `llm` sends one call to the `/v1/chat/completions` of the stub.
No test loads a model, starts a GPU or calls a service. A fixture with a `source` key is
hand-written from the API shapes, not recorded. The ComfyUI upload routes match the uploaded file
name and answer that name, as ComfyUI does.

## Links

- Reference: [ai-media](../../docs/site/reference/modules/ai-media.md).
- Guide: [AI Media](../../docs/site/ai/ai-media.md).
