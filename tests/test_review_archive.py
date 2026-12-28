import io
from pathlib import Path
import runpy
import tarfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
inspect = runpy.run_path(str(ROOT / 'scripts/verify-review-archive.py'))['inspect']
example = (ROOT / '.env.example').read_bytes()


def check(entries):
    source = io.BytesIO()
    with tarfile.open(fileobj=source, mode='w') as out:
        for name, data, kind in entries:
            member = tarfile.TarInfo(name)
            member.type = kind
            member.size = len(data)
            out.addfile(member, io.BytesIO(data))
    source.seek(0)
    with tarfile.open(fileobj=source) as stream:
        return inspect(stream)


class Archive(unittest.TestCase):
    template = ('.env.example', example, tarfile.REGTYPE)

    def test_keep_exact_template_and_workflows(self):
        files, modes = check([self.template, ('./.github/actions', b'x', tarfile.REGTYPE)])
        self.assertEqual(len(files), 2)
        self.assertEqual(modes['.github/actions'][0], '100644')

    def test_reject_template_change_or_omission(self):
        for entries in [[], [('.env.example', b'x', tarfile.REGTYPE)]]:
            with self.assertRaisesRegex(ValueError, 'template'):
                check(entries)

    def test_reject_nested_denied_paths_aliases_and_duplicates(self):
        for name in ['.env', './.env.example', '.env.beta', '.env.example.bak',
                     '/app', '../app', 'app/../a', 'app/.env.example', 'app/.DATA/db',
                     'app/node_modules/a', 'app/.git/config', 'a\\b', 'a//b', 'foo', 'FOO']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                check([self.template, ('foo', b'', tarfile.REGTYPE), (name, b'', tarfile.REGTYPE)])

    def test_reject_non_regular(self):
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.FIFOTYPE):
            with self.assertRaisesRegex(ValueError, 'link or special'):
                check([self.template, ('file', b'', kind)])
