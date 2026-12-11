from pathlib import Path

import pytest
from launchwright.gpu_image import (
    base_manifest,
    builtin_bases,
    load_recipes,
    lock_problems,
    render_base,
    render_dockerfile,
)
from launchwright.kernel import LaunchwrightError

from ...support.project import CUDA_DEVEL

B = "0123456789ab"
C = "ba9876543210"
#: ``bases/cu128.toml`` is the built-in cu128 base with torch 2.11.1, a project override.
FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"


def test_builtin_bases_are_data() -> None:
    bases = builtin_bases()
    assert sorted(bases) == ["cu128", "cu130"]
    cu128 = bases["cu128"]
    assert cu128.image == "python:3.12-slim"
    assert (cu128.torch.torch, cu128.torch.torchvision, cu128.torch.torchaudio) == (
        "2.11.0",
        "0.26.0",
        "2.11.0",
    )
    assert cu128.index.endswith("/cu128")
    assert "startswith('12.8')" in cu128.check.command
    assert "startswith('13')" in bases["cu130"].check.command


def test_render_base_installs_the_trio_registers_libraries_and_asserts_cuda() -> None:
    lines = render_base(builtin_bases()["cu128"], ["ffmpeg"])
    assert lines[0] == "FROM python:3.12-slim AS system"
    assert "apt-get install --no-install-recommends -y ffmpeg" in lines[1]
    assert lines[2] == (
        "RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cu128 "
        "torch==2.11.0 torchvision==0.26.0 torchaudio==2.11.0"
    )
    assert "/usr/local/lib/python3.12/site-packages/nvidia/*/lib" in lines[3]
    assert "ldconfig" in lines[3]
    assert lines[4].startswith("RUN python -c ")


def test_load_recipes_reads_families_and_targets(project: Path) -> None:
    recipes = load_recipes(project)
    assert sorted(recipes.families) == ["speech", "vision"]
    assert recipes.families["speech"].lock_path == "gpu/families/speech.txt"
    assert recipes.target("gpu").families == ["speech", "vision"]
    assert recipes.target("gpu-trusted").trusted is True
    with pytest.raises(LaunchwrightError) as info:
        recipes.target("none")
    assert info.value.code == "gpu-image.target.unknown"


def test_dockerfile_has_one_venv_per_family_and_two_tagged_stages(project: Path) -> None:
    text = render_dockerfile(load_recipes(project), "gpu", ["src"], base_hash=B, code_hash=C)
    assert f"Stage deps is base-{B}. Stage image is img-{B}-{C}." in text
    assert "apt-get install --no-install-recommends -y ffmpeg libgl1" in text
    assert "FROM system AS fam-speech" in text
    assert 'COPY ["gpu/families/speech.txt", "/build/families/speech.txt"]' in text
    assert "python -m venv --system-site-packages /opt/svc/speech" in text
    assert "/opt/svc/vision/bin/python -c 'import vllm'" in text
    assert 'COPY --from=fam-vision ["/opt/svc/vision", "/opt/svc/vision"]' in text
    assert "ENV PYTHONPATH=/opt/lw/current/src" in text
    assert 'ENTRYPOINT ["python", "-m", "app.host"]' in text
    assert f'"base": "{B}"' in text
    assert f'COPY ["src", "/opt/lw/releases/{C}/src"]' in text
    # Untrusted: sources compile to bytecode in the code stage; the image copies that stage.
    assert f"python -m compileall -b -q /opt/lw/releases/{C}" in text
    assert f'COPY --from=code ["/opt/lw/releases/{C}", "/opt/lw/releases/{C}"]' in text
    assert f"RUN ln -sfn releases/{C} /opt/lw/current" in text
    stages = [line.split(" AS ")[1] for line in text.splitlines() if " AS " in line]
    assert stages == ["system", "fam-speech", "fam-vision", "deps", "code", "image"]


def test_image_stage_writes_the_code_and_the_release_build_arg(project: Path) -> None:
    text = render_dockerfile(load_recipes(project), "gpu", ["src"], base_hash=B, code_hash=C)
    image = text.split("FROM deps AS image\n", 1)[1].splitlines()
    assert image[2:4] == [
        "ARG LW_RELEASE=dev",
        f'RUN printf \'{{"base":"{B}","code":"{C}","release":"%s","target":"gpu"}}\\n\' '
        '"$LW_RELEASE" > /opt/lw/image.json',
    ]
    deps = text.split("FROM deps AS image", 1)[0]
    assert "LW_RELEASE" not in deps


def test_load_recipes_reads_the_service_tables(project: Path) -> None:
    images = project / "gpu" / "images.toml"
    images.write_text(
        images.read_text(encoding="utf-8")
        + '[service."speech.transcribe"]\ncontract = 2\nweights = ["b", "a"]\npaths = ["src"]\n',
        encoding="utf-8",
    )
    service = load_recipes(project).service("speech.transcribe")
    assert (service.contract, service.weights, service.paths) == (2, ["a", "b"], ["src"])


@pytest.mark.parametrize(
    ("table", "problem"),
    [
        ('[service.speech]\ncontract = "1"\npaths = ["src"]\n', "contract: Input should be"),
        ('[service.speech]\ncontract = 0\npaths = ["src"]\n', "greater than or equal to 1"),
        ('[service.speech]\ncontract = 1\npaths = ["../x"]\n', "without '..'"),
        ('[service.speech]\ncontract = 1\nweights = ["a", "a"]\npaths = ["src"]\n', "twice"),
        ('[service.Speech]\ncontract = 1\npaths = ["src"]\n', "not a service name"),
    ],
)
def test_a_bad_service_table_names_the_problem(project: Path, table: str, problem: str) -> None:
    (project / "gpu" / "images.toml").write_text(table, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(project)
    assert info.value.code == "gpu-image.recipe.invalid"
    assert problem in info.value.message


def test_trusted_target_keeps_sources(project: Path) -> None:
    text = render_dockerfile(
        load_recipes(project), "gpu-trusted", ["src"], base_hash=B, code_hash=C
    )
    assert "compileall" not in text
    assert "fam-vision" not in text
    assert 'dev.launchwright.trusted="true"' in text


def test_a_project_base_overrides_a_builtin_one(project: Path) -> None:
    bases = project / "gpu" / "bases"
    bases.mkdir()
    text = (FIXTURES / "bases" / "cu128.toml").read_text(encoding="utf-8")
    (bases / "cu128.toml").write_text(text, encoding="utf-8")
    assert load_recipes(project).bases["cu128"].torch.torch == "2.11.1"


def test_lock_problems() -> None:
    good = "--index-url https://x.invalid\nfoo==1.0 \\\n    --hash=sha256:ab\n# note\nbar @ https://x.invalid/bar.whl\n"
    assert lock_problems(good) == []
    assert lock_problems("foo>=1\n-r other.txt\n-e .\n") == [
        "line 1: 'foo>=1' is not an exact pin (use ==)",
        "line 2: option -r is not allowed in a lock",
        "line 3: option -e is not allowed in a lock",
    ]


def test_an_unpinned_family_lock_is_refused(project: Path) -> None:
    (project / "gpu" / "families" / "speech.txt").write_text(
        "faster-whisper>=1\n", encoding="utf-8"
    )
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(project)
    assert info.value.code == "gpu-image.family.unpinned"
    assert info.value.context["problems"] == [
        "line 1: 'faster-whisper>=1' is not an exact pin (use ==)"
    ]


@pytest.mark.parametrize(
    ("file", "text", "problem"),
    [
        ("images.toml", '[target.gpu]\nbase = "cu999"\n', "no base line 'cu999'"),
        ("images.toml", '[target.gpu]\nbase = "cu128"\nfamilies = ["none"]\n', "no family 'none'"),
        (
            "images.toml",
            '[target.gpu]\nbase = "cu130"\nfamilies = ["vision"]\n',
            "needs base 'cu128'",
        ),
        ("images.toml", '[target.gpu]\nbase = "cu128"\nextra = 1\n', "extra: Extra inputs"),
        ("images.toml", "[other]\nx = 1\n", "unknown table other"),
        ("families/speech.toml", 'lock = "none.txt"\ncheck = "import x"\n', "lock: no file"),
        ("families/speech.toml", 'lock = "../../x"\ncheck = "import x"\n', "without '..'"),
        ("families/speech.toml", 'lock = "/etc/passwd"\ncheck = "import x"\n', "relative path"),
        ("families/speech.toml", 'lock = "speech.txt"\ncheck = "a\\nb"\n', "one line"),
        (
            "families/speech.toml",
            'lock = "speech.txt"\ncheck = "x"\napt = ["Bad Name"]\n',
            "apt package",
        ),
    ],
)
def test_a_bad_recipe_names_the_problem(project: Path, file: str, text: str, problem: str) -> None:
    (project / "gpu" / file).write_text(text, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(project)
    assert info.value.code == "gpu-image.recipe.invalid"
    assert problem in info.value.message


def test_a_project_without_recipes_has_no_targets(tmp_path: Path) -> None:
    recipes = load_recipes(tmp_path)
    assert recipes.targets == {}
    assert sorted(recipes.bases) == ["cu128", "cu130"]


def media(project: Path) -> str:
    return render_dockerfile(load_recipes(project), "media", ["src"], base_hash=B, code_hash=C)


def test_renders_the_builder_stage_first_on_its_pinned_image(script_project: Path) -> None:
    text = media(script_project)
    stages = [line.split(" AS ")[1] for line in text.splitlines() if " AS " in line]
    assert stages == [
        "bld-flash-attn",
        "system",
        "fam-speech",
        "fam-comfyui",
        "deps",
        "code",
        "image",
    ]
    head = text.split("FROM python:3.12-slim AS system", 1)[0]
    builder = head.split(f"FROM {CUDA_DEVEL} AS bld-flash-attn\n", 1)[1]
    assert "apt-get install --no-install-recommends -y python3.12-dev python3.12-venv" in builder
    assert "COPY <<'LW_FAMILY' /build/lw/family.sh" in builder
    assert (
        'COPY ["gpu/builders/flash-attn.sh", "/build/builders/flash-attn/flash-attn.sh"]' in builder
    )
    assert (
        'COPY ["config/gpu/torch.txt", "/build/builders/flash-attn/config/gpu/torch.txt"]'
        in builder
    )
    assert builder.rstrip().endswith(
        "RUN mkdir -p /out \\\n && BASH_ENV=/build/lw/family.sh bash -e "
        "/build/builders/flash-attn/flash-attn.sh /out"
    )


def test_system_stage_writes_the_family_shell_and_the_torch_constraints(
    script_project: Path,
) -> None:
    text = media(script_project)
    system = text.split("FROM python:3.12-slim AS system\n", 1)[1].split("\nFROM ", 1)[0]
    assert "apt-get install --no-install-recommends -y git" in system
    assert "COPY <<'LW_FAMILY' /build/lw/family.sh" in system
    for function in ("lw_venv()", "lw_pin()", "lw_no_torch()", "lw_same_torch()"):
        assert function in system
    assert (
        "COPY <<'LW_TORCH' /build/lw/torch-constraints.txt\n"
        "torch==2.11.0\ntorchvision==0.26.0\ntorchaudio==2.11.0\nLW_TORCH"
    ) in system


def test_script_family_mounts_the_builder_and_runs_its_script(script_project: Path) -> None:
    stage = media(script_project).split("FROM system AS fam-comfyui\n", 1)[1].split("\n\n", 1)[0]
    assert stage.splitlines()[:2] == [
        'COPY ["gpu/families/comfyui.sh", "/build/families/comfyui/comfyui.sh"]',
        'COPY ["config/gpu/nodes.txt", "/build/families/comfyui/config/gpu/nodes.txt"]',
    ]
    assert stage.split("\n", 2)[2] == (
        "RUN --mount=type=bind,from=bld-flash-attn,source=/out,target=/build/uses/flash-attn \\\n"
        " . /build/lw/family.sh \\\n"
        " && lw_venv /opt/svc/comfyui \\\n"
        " && BASH_ENV=/build/lw/family.sh bash -e /build/families/comfyui/comfyui.sh "
        "/opt/svc/comfyui \\\n"
        " && /opt/svc/comfyui/bin/python -c 'import torch, flash_attn_2_cuda'"
    )
    assert 'COPY --from=fam-comfyui ["/opt/svc/comfyui", "/opt/svc/comfyui"]' in media(
        script_project
    )


def test_a_family_with_a_lock_and_a_script_installs_the_lock_first(script_project: Path) -> None:
    families = script_project / "gpu" / "families"
    (families / "comfyui.txt").write_text("comfyui-frontend-package==1.30.6\n", encoding="utf-8")
    recipe = families / "comfyui.toml"
    recipe.write_text('lock = "comfyui.txt"\n' + recipe.read_text(encoding="utf-8"))
    stage = media(script_project).split("FROM system AS fam-comfyui\n", 1)[1].split("\n\n", 1)[0]
    assert stage.splitlines()[0] == (
        'COPY ["gpu/families/comfyui.txt", "/build/families/comfyui.txt"]'
    )
    assert (
        " && lw_venv /opt/svc/comfyui \\\n"
        " && /opt/svc/comfyui/bin/pip install --no-cache-dir -r /build/families/comfyui.txt \\\n"
        " && BASH_ENV="
    ) in stage


def test_target_env_renders_one_env_line_per_name_in_deps(script_project: Path) -> None:
    deps = media(script_project).split("FROM system AS deps\n", 1)[1].split("\n\n", 1)[0]
    assert 'ENV COMFY_PORT="8188"' in deps.splitlines()
    assert 'ENV HF_HUB_OFFLINE="1"' in deps.splitlines()


def test_a_target_without_a_script_family_renders_no_build_shell(script_project: Path) -> None:
    text = render_dockerfile(
        load_recipes(script_project), "gpu", ["src"], base_hash=B, code_hash=C
    )
    assert "/build/lw/" not in text
    assert "bld-" not in text


TAILNET = "registry.invalid/net/tailnet@sha256:" + "cd" * 32
COPY = f'[[target.x.copy]]\nfrom = "{TAILNET}"\n'


def test_deps_stage_copies_each_path_of_a_copy_entry_from_its_pinned_image(
    script_project: Path,
) -> None:
    images = script_project / "gpu" / "images.toml"
    paths = 'paths = ["/usr/local/bin/tailscale", "/usr/local/bin/tailscaled"]\n'
    entry = f'[[target.gpu.copy]]\nfrom = "{TAILNET}"\n{paths}'
    plain = load_recipes(script_project)
    images.write_text(images.read_text(encoding="utf-8") + entry, encoding="utf-8")
    recipes = load_recipes(script_project)
    text = render_dockerfile(recipes, "gpu", ["src"], base_hash=B, code_hash=C)
    deps = text.split("FROM system AS deps\n", 1)[1].split("FROM system AS code", 1)[0]
    for name in ("tailscale", "tailscaled"):
        path = f"/usr/local/bin/{name}"
        assert f'COPY --from={TAILNET} ["{path}", "{path}"]' in deps.splitlines()
    # The base hash covers the rendered deps stages, so a copy entry moves it.
    assert base_manifest(recipes, "gpu") != base_manifest(plain, "gpu")


BUILDER = "builders/flash-attn.toml"
COMFYUI = "families/comfyui.toml"
SCRIPT = 'script = "comfyui.sh"\n'
TARGET = '[target.x]\nbase = "cu128"\n'


@pytest.mark.parametrize(
    ("file", "text", "problem"),
    [
        (BUILDER, 'from = "nvidia/cuda:12.8.1"\nscript = "flash-attn.sh"\n', "sha256"),
        (BUILDER, f'from = "{CUDA_DEVEL}"\nscript = "none.sh"\n', "script: no file"),
        (COMFYUI, 'check = "import x"\n', "one of lock and script"),
        (COMFYUI, SCRIPT + 'uses = ["none"]\ncheck = "x"\n', "no builder 'none'"),
        (COMFYUI, SCRIPT + 'files = ["none"]\ncheck = "x"\n', "files:"),
        (COMFYUI, 'script = "../../x.sh"\ncheck = "x"\n', "without '..'"),
        (COMFYUI, 'lock = "comfyui.sh"\nfiles = ["src"]\ncheck = "x"\n', "need a script"),
        ("images.toml", TARGET + 'env = { LW_HOST = "1" }\n', "LW_"),
        ("images.toml", TARGET + 'env = { lower = "1" }\n', "env name"),
        ("images.toml", TARGET + 'env = { DB = "postgres://u:p@h/d" }\n', "connection string"),
    ],
)
def test_a_bad_script_recipe_names_the_problem(
    script_project: Path, file: str, text: str, problem: str
) -> None:
    (script_project / "gpu" / file).write_text(text, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(script_project)
    assert info.value.code == "gpu-image.recipe.invalid"
    assert problem in info.value.message


@pytest.mark.parametrize(
    ("entry", "problem"),
    [
        ('[[target.x.copy]]\nfrom = "a/b:1"\npaths = ["/x"]\n', "sha256"),
        (COPY + 'paths = ["bin/x"]\n', "absolute file path"),
        (COPY + 'paths = ["/bin/*"]\n', "absolute file path"),
        (COPY + 'paths = ["/a/../x"]\n', "absolute file path"),
        (COPY + 'paths = ["/x", "/x"]\n', "path twice"),
        (COPY + "paths = []\n", "paths"),
    ],
)
def test_a_bad_copy_entry_names_the_problem(script_project: Path, entry: str, problem: str) -> None:
    (script_project / "gpu" / "images.toml").write_text(TARGET + entry, encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(script_project)
    assert info.value.code == "gpu-image.recipe.invalid"
    assert problem in info.value.message


def pool_dockerfile(project: Path, variant: str) -> str:
    return render_dockerfile(
        load_recipes(project),
        "pool",
        ["src"],
        base_hash=B,
        code_hash=C,
        weights_file=".lw/gpu-image/pool.weights.lock",
        variant=variant,
    )


def test_deps_stage_copies_the_weights_lock_to_the_host_root(pool_project: Path) -> None:
    text = pool_dockerfile(pool_project, "untrusted")
    deps = text.split("FROM system AS deps\n", 1)[1].split("FROM system AS code", 1)[0]
    assert 'COPY [".lw/gpu-image/pool.weights.lock", "/opt/lw/weights.lock"]' in deps.splitlines()
    plain = render_dockerfile(load_recipes(pool_project), "gpu", ["src"], base_hash=B, code_hash=C)
    assert "weights.lock" not in plain


def test_variants_share_the_stages_up_to_deps_and_differ_after(pool_project: Path) -> None:
    trusted = pool_dockerfile(pool_project, "trusted")
    untrusted = pool_dockerfile(pool_project, "untrusted")

    def halves(text: str) -> tuple[str, str]:
        body = text.split("\n\n", 1)[1]
        deps, rest = body.split("FROM system AS code\n", 1)
        return deps, rest

    assert halves(trusted)[0] == halves(untrusted)[0]
    assert "dev.launchwright.trusted" not in halves(trusted)[0]
    assert "compileall" not in halves(trusted)[1]
    assert f"python -m compileall -b -q /opt/lw/releases/{C}" in halves(untrusted)[1]
    label = f'LABEL dev.launchwright.code="{C}" dev.launchwright.trusted='
    assert trusted.splitlines()[-1] == label + '"true"'
    assert untrusted.splitlines()[-1] == label + '"false"'
    assert "for target pool, variant untrusted." in untrusted.splitlines()[1]
    # image.json names the target, not the variant.
    assert '"release":"%s","target":"pool"}' in untrusted


def test_image_stage_runs_the_target_check_in_each_family_after_the_code_copy(
    pool_project: Path,
) -> None:
    image = pool_dockerfile(pool_project, "untrusted").split("FROM deps AS image\n", 1)[1]
    lines = image.splitlines()
    checks = [line for line in lines if " -B -c " in line]
    assert checks == [
        "RUN /opt/svc/speech/bin/python -B -c 'import app.host' \\",
        "RUN /opt/svc/vision/bin/python -B -c 'import app.host' \\",
    ]
    first = lines.index(checks[0])
    assert lines[first + 1] == (
        " || { echo 'target pool: family speech fails the check' >&2; exit 1; }"
    )
    assert lines.index(f"RUN ln -sfn releases/{C} /opt/lw/current") < first
    deps = pool_dockerfile(pool_project, "untrusted").split("FROM deps AS image", 1)[0]
    assert "import app.host" not in deps


def test_refuses_a_render_when_the_variant_does_not_fit_the_target(pool_project: Path) -> None:
    recipes = load_recipes(pool_project)
    for target, variant in (("pool", None), ("gpu", "untrusted")):
        with pytest.raises(LaunchwrightError) as info:
            render_dockerfile(
                recipes, target, ["src"], base_hash=B, code_hash=C, variant=variant
            )
        assert info.value.code == "gpu-image.target.variant", target


@pytest.mark.parametrize(
    ("old", "new", "problem"),
    [
        ("weightsLock = true", "trusted = true", "variants and trusted do not go together"),
        (
            "weightsLock = true",
            'repository = "registry.invalid/acme/own"',
            "variants and repository do not go together",
        ),
        ('families = ["speech", "vision"]\npythonpath', "pythonpath", "check needs a family"),
        ('check = "import app.host"', 'check = "import a\\nimport b"', "must be one line"),
        ('trusted = "registry.invalid/acme/pool"', 'trusted = "Not A Repo"', "not an image"),
        ("untrusted = ", "rented = ", "variants.rented"),
        (
            'trusted = "registry.invalid/acme/pool"',
            'trusted = "registry.invalid/acme/pool-rented"',
            "one repository for two variants",
        ),
        (
            'untrusted = "registry.invalid/acme/pool-rented"\n',
            "",
            "variants needs both trusted and untrusted",
        ),
    ],
)
def test_a_bad_pool_target_names_the_problem(
    pool_project: Path, old: str, new: str, problem: str
) -> None:
    images = pool_project / "gpu" / "images.toml"
    text = images.read_text(encoding="utf-8")
    assert old in text
    images.write_text(text.replace(old, new), encoding="utf-8")
    with pytest.raises(LaunchwrightError) as info:
        load_recipes(pool_project)
    assert info.value.code == "gpu-image.recipe.invalid"
    assert problem in info.value.message
