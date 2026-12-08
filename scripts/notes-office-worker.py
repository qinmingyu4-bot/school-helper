"""Convert one document from the systemd socket, writing only the PDF to stdout."""
from pathlib import Path
import subprocess
import sys
import tempfile

LIMIT = 50 * 1024 * 1024


def convert(stream, output):
    extension = stream.readline(6).strip()
    if extension not in (b"doc", b"docx", b"ppt", b"pptx"):
        return
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        source = work / ("source." + extension.decode("ascii"))
        data = stream.read(LIMIT + 1)
        if not 0 < len(data) <= LIMIT:
            return
        source.write_bytes(data)
        del data
        subprocess.run(
            ["/usr/bin/soffice", "-env:UserInstallation=" + (work / "profile").as_uri(),
             "--headless", "--norestore", "--convert-to", "pdf", "--outdir", temp, str(source)],
            cwd=temp, env={"HOME": temp, "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8",
                           "SAL_USE_VCLPLUGIN": "svp"}, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=75)
        pdf = work / "source.pdf"
        if pdf.is_file() and 0 < pdf.stat().st_size <= LIMIT:
            output.write(pdf.read_bytes())


if __name__ == "__main__":
    convert(sys.stdin.buffer, sys.stdout.buffer)
