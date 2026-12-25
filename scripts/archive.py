"""Package only the distributable files after npm run build. No third-party dependencies."""
from pathlib import Path
import json
import tarfile
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
VERSION = PACKAGE["version"]
DSH = PACKAGE["name"]
PREFIX = f"skills/{DSH}/"


def archive(name, files):
    target = DIST / f"{name}-{VERSION}.zip"
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=9) as bundle:
        for entry, source in sorted(files.items()):
            bundle.write(source, entry)
    with ZipFile(target) as bundle:
        if bundle.testzip() is not None or set(bundle.namelist()) != set(files):
            raise ValueError(f"Invalid contents in {target}")
        for entry, source in files.items():
            if bundle.read(entry) != source.read_bytes():
                raise ValueError(f"File changed during packaging: {source}")
    print(f"{target.name}  {len(files)} files  {target.stat().st_size} bytes")


def main():
    if not (DIST / "dev-kickoff.txt").exists():
        raise SystemExit("Run npm run build first.")
    with tarfile.open(DIST / f"{DSH}-{VERSION}.tgz", "r:gz") as bundle:
        package_files = {}
        for item in bundle:
            if not item.isfile():
                continue
            path = Path(item.name).relative_to("package")
            source = ROOT / path
            if ".." in path.parts or not source.is_file() or bundle.extractfile(item).read() != source.read_bytes():
                raise ValueError(f"DSH archive is stale: {path}. Run npm run build.")
            package_files[path.as_posix()] = source
    skill = {"dev-kickoff/LICENSE": DIST / "dev-kickoff/LICENSE"}
    for path in package_files:
        if path.startswith(PREFIX):
            entry = "dev-kickoff/" + path[len(PREFIX):]
            skill[entry] = DIST / entry
            if package_files[path].read_bytes() != skill[entry].read_bytes():
                raise ValueError(f"Rebuild portable assets: {path}")
    mcp = {
        "dev-kickoff-mcp/" + name: DIST / "dev-kickoff-mcp" / name
        for name in ("server.mjs", "parallel-check.mjs", "parallel-example.json", "dev-kickoff.txt", "LICENSE", "package.json")
    }
    guide = {"通用版使用说明.md": DIST / "通用版使用说明.md"}
    if (DIST / "dev-kickoff.txt").read_bytes() != mcp["dev-kickoff-mcp/dev-kickoff.txt"].read_bytes():
        raise ValueError("Rebuild chat instructions.")
    archive("dev-kickoff-skill", skill)
    archive("dev-kickoff-mcp", {**mcp, **guide})
    archive("dev-kickoff-universal", {**skill, **mcp, **guide, "dev-kickoff.txt": DIST / "dev-kickoff.txt"})
    sources = dict(package_files)
    for pattern in (".gitattributes", ".gitignore", "scripts/*.mjs", "scripts/archive.py", "tests/*.test.mjs", "integrations/mcp/server.mjs"):
        for file in ROOT.glob(pattern):
            sources[file.relative_to(ROOT).as_posix()] = file
    archive("dev-kickoff-source", {f"{DSH}/{entry}": src for entry, src in sources.items()})


if __name__ == "__main__":
    main()
